//! Puente local y autenticado entre Jarvis y el almacén de productividad de Appa.
//!
//! El servidor escucha exclusivamente en `127.0.0.1`, no habilita CORS y exige
//! un bearer token de alta entropía. La capa HTTP es deliberadamente pequeña:
//! no sirve archivos, no acepta rutas arbitrarias y limita tanto cabeceras como
//! cuerpos. Todas las mutaciones reutilizan los comandos de dominio de Appa para
//! conservar recordatorios, actividad y relaciones SQLite existentes.

use crate::{commands, database};
use chrono::{DateTime, NaiveDate, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

const BRIDGE_HOST: &str = "127.0.0.1";
const BRIDGE_PORT: u16 = 47_651;
const API_VERSION: &str = "v1";
const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 64 * 1024;
// Consumir excesos moderados antes de cerrar evita que Windows convierta el
// `413` en un reset TCP mientras el cliente todavía está enviando el cuerpo.
// El tope sigue siendo pequeño y el socket conserva su timeout de lectura.
const MAX_REJECTED_BODY_DRAIN_BYTES: usize = 256 * 1024;
const MAX_ACTIVE_CONNECTIONS: usize = 8;
const DEFAULT_LIMIT: usize = 200;
const MAX_LIMIT: usize = 500;

const CAPABILITIES: &[&str] = &[
    "tasks.read",
    "tasks.write",
    "projects.read",
    "projects.write",
    "calendar.read",
    "calendar.write",
    "agenda.read",
    "inbox.read",
    "inbox.write",
    "focus.read",
    "focus.write",
    "context.read",
    "notifications.write",
    "sync.read",
    "delivery.write",
    "calendar.reschedule",
    "navigation.write",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeDescriptor {
    pub schema_version: u8,
    pub enabled: bool,
    pub host: String,
    pub port: u16,
    pub base_url: String,
    pub token: String,
    pub api_version: String,
    pub generated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeStatus {
    pub running: bool,
    pub host: String,
    pub port: u16,
    pub api_version: String,
    pub capabilities: Vec<String>,
    pub detail: String,
}

impl Default for BridgeStatus {
    fn default() -> Self {
        Self {
            running: false,
            host: BRIDGE_HOST.to_string(),
            port: BRIDGE_PORT,
            api_version: API_VERSION.to_string(),
            capabilities: CAPABILITIES
                .iter()
                .map(|item| (*item).to_string())
                .collect(),
            detail: "El puente local todavía no se inició.".to_string(),
        }
    }
}

static BRIDGE_STATUS: OnceLock<Mutex<BridgeStatus>> = OnceLock::new();

fn status_cell() -> &'static Mutex<BridgeStatus> {
    BRIDGE_STATUS.get_or_init(|| Mutex::new(BridgeStatus::default()))
}

fn set_status(running: bool, detail: impl Into<String>) {
    if let Ok(mut status) = status_cell().lock() {
        status.running = running;
        status.detail = detail.into();
    }
}

#[tauri::command]
pub fn get_jarvis_bridge_status() -> BridgeStatus {
    status_cell()
        .lock()
        .map(|status| status.clone())
        .unwrap_or_else(|_| BridgeStatus {
            detail: "No se pudo consultar el estado del puente.".to_string(),
            ..BridgeStatus::default()
        })
}

pub fn descriptor_path() -> Result<PathBuf, String> {
    Ok(database::data_dir()?.join("jarvis-bridge.json"))
}

fn valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn descriptor_is_valid(descriptor: &BridgeDescriptor) -> bool {
    descriptor.schema_version == 1
        && descriptor.host == BRIDGE_HOST
        && descriptor.port == BRIDGE_PORT
        && descriptor.base_url == format!("http://{BRIDGE_HOST}:{BRIDGE_PORT}/{API_VERSION}")
        && descriptor.api_version == API_VERSION
        && valid_token(&descriptor.token)
}

fn read_descriptor(path: &Path) -> Option<BridgeDescriptor> {
    let bytes = fs::read(path).ok()?;
    if bytes.len() > 8 * 1024 {
        return None;
    }
    let descriptor: BridgeDescriptor = serde_json::from_slice(&bytes).ok()?;
    descriptor_is_valid(&descriptor).then_some(descriptor)
}

fn write_descriptor_atomic(path: &Path, descriptor: &BridgeDescriptor) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "No se pudo resolver la carpeta del descriptor.".to_string())?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    let temporary = parent.join(format!(".jarvis-bridge-{}.tmp", Uuid::new_v4().simple()));
    let bytes = serde_json::to_vec_pretty(descriptor).map_err(|error| error.to_string())?;
    let result = (|| -> Result<(), String> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|error| error.to_string())?;
        file.write_all(&bytes).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&temporary, fs::Permissions::from_mode(0o600))
                .map_err(|error| error.to_string())?;
        }

        if path.exists() {
            let preserved = parent.join(format!(
                "jarvis-bridge.invalid-{}-{}.json",
                Utc::now().format("%Y%m%d-%H%M%S"),
                Uuid::new_v4()
                    .simple()
                    .to_string()
                    .chars()
                    .take(8)
                    .collect::<String>()
            ));
            fs::rename(path, preserved).map_err(|error| error.to_string())?;
        }
        fs::rename(&temporary, path).map_err(|error| error.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

fn load_or_create_descriptor() -> Result<BridgeDescriptor, String> {
    let path = descriptor_path()?;
    if let Some(descriptor) = read_descriptor(&path) {
        return Ok(descriptor);
    }
    let descriptor = BridgeDescriptor {
        schema_version: 1,
        enabled: true,
        host: BRIDGE_HOST.to_string(),
        port: BRIDGE_PORT,
        base_url: format!("http://{BRIDGE_HOST}:{BRIDGE_PORT}/{API_VERSION}"),
        token: format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple()),
        api_version: API_VERSION.to_string(),
        generated_at: Utc::now().to_rfc3339(),
    };
    write_descriptor_atomic(&path, &descriptor)?;
    Ok(descriptor)
}

#[derive(Debug)]
struct HttpRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

#[derive(Debug)]
struct HttpResponse {
    status: u16,
    body: Value,
    headers: Vec<(String, String)>,
}

impl HttpResponse {
    fn ok(body: Value) -> Self {
        Self {
            status: 200,
            body,
            headers: Vec::new(),
        }
    }

    fn created(body: Value) -> Self {
        Self {
            status: 201,
            body,
            headers: Vec::new(),
        }
    }

    fn error(status: u16, code: &str, message: impl Into<String>) -> Self {
        Self {
            status,
            body: json!({ "error": { "code": code, "message": message.into() } }),
            headers: Vec::new(),
        }
    }
}

#[derive(Debug)]
struct ParseError {
    status: u16,
    code: &'static str,
    message: &'static str,
}

fn header_end(bytes: &[u8]) -> Option<usize> {
    bytes.windows(4).position(|window| window == b"\r\n\r\n")
}

fn percent_decode(value: &str) -> Result<String, ParseError> {
    let bytes = value.as_bytes();
    let mut decoded = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if index + 2 < bytes.len() => {
                let pair =
                    std::str::from_utf8(&bytes[index + 1..index + 3]).map_err(|_| ParseError {
                        status: 400,
                        code: "invalid_encoding",
                        message: "La URL contiene una codificación inválida.",
                    })?;
                let byte = u8::from_str_radix(pair, 16).map_err(|_| ParseError {
                    status: 400,
                    code: "invalid_encoding",
                    message: "La URL contiene una codificación inválida.",
                })?;
                decoded.push(byte);
                index += 3;
            }
            b'%' => {
                return Err(ParseError {
                    status: 400,
                    code: "invalid_encoding",
                    message: "La URL contiene una codificación inválida.",
                })
            }
            b'+' => {
                decoded.push(b' ');
                index += 1;
            }
            byte => {
                decoded.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8(decoded).map_err(|_| ParseError {
        status: 400,
        code: "invalid_encoding",
        message: "La URL no contiene texto UTF-8 válido.",
    })
}

fn parse_target(target: &str) -> Result<(String, HashMap<String, String>), ParseError> {
    if !target.starts_with('/') || target.len() > 2_048 || target.contains('#') {
        return Err(ParseError {
            status: 400,
            code: "invalid_target",
            message: "La ruta solicitada no es válida.",
        });
    }
    let (raw_path, raw_query) = target.split_once('?').unwrap_or((target, ""));
    let path = percent_decode(raw_path)?;
    if path.contains('\0') || path.split('/').any(|part| part == "." || part == "..") {
        return Err(ParseError {
            status: 400,
            code: "invalid_target",
            message: "La ruta solicitada no está permitida.",
        });
    }
    let mut query = HashMap::new();
    for part in raw_query.split('&').filter(|item| !item.is_empty()) {
        let (key, value) = part.split_once('=').unwrap_or((part, ""));
        let key = percent_decode(key)?;
        let value = percent_decode(value)?;
        if key.len() > 64 || value.len() > 512 || query.insert(key, value).is_some() {
            return Err(ParseError {
                status: 400,
                code: "invalid_query",
                message: "Los parámetros de consulta no son válidos.",
            });
        }
    }
    Ok((path, query))
}

fn read_http_request(reader: &mut impl Read) -> Result<HttpRequest, ParseError> {
    let mut bytes = Vec::with_capacity(2_048);
    let mut chunk = [0_u8; 2_048];
    let end = loop {
        let count = reader.read(&mut chunk).map_err(|_| ParseError {
            status: 400,
            code: "read_failed",
            message: "No se pudo leer la solicitud local.",
        })?;
        if count == 0 {
            return Err(ParseError {
                status: 400,
                code: "incomplete_request",
                message: "La solicitud local está incompleta.",
            });
        }
        bytes.extend_from_slice(&chunk[..count]);
        if let Some(end) = header_end(&bytes) {
            if end > MAX_HEADER_BYTES {
                return Err(ParseError {
                    status: 431,
                    code: "headers_too_large",
                    message: "Las cabeceras superan el límite permitido.",
                });
            }
            break end;
        }
        if bytes.len() > MAX_HEADER_BYTES {
            return Err(ParseError {
                status: 431,
                code: "headers_too_large",
                message: "Las cabeceras superan el límite permitido.",
            });
        }
    };

    let header_text = std::str::from_utf8(&bytes[..end]).map_err(|_| ParseError {
        status: 400,
        code: "invalid_headers",
        message: "Las cabeceras no son UTF-8 válido.",
    })?;
    let mut lines = header_text.split("\r\n");
    let mut request_line = lines
        .next()
        .ok_or(ParseError {
            status: 400,
            code: "invalid_request_line",
            message: "La línea de solicitud no es válida.",
        })?
        .split_whitespace();
    let method = request_line.next().unwrap_or("").to_ascii_uppercase();
    let target = request_line.next().unwrap_or("");
    let version = request_line.next().unwrap_or("");
    if request_line.next().is_some()
        || !matches!(method.as_str(), "GET" | "POST" | "PATCH")
        || !matches!(version, "HTTP/1.0" | "HTTP/1.1")
    {
        return Err(ParseError {
            status: 400,
            code: "invalid_request_line",
            message: "La línea de solicitud no es válida.",
        });
    }
    let (path, query) = parse_target(target)?;
    let mut headers = HashMap::new();
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(ParseError {
            status: 400,
            code: "invalid_headers",
            message: "Una cabecera no es válida.",
        })?;
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim().to_string();
        if name.is_empty()
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || value.contains(['\r', '\n', '\0'])
            || headers.insert(name, value).is_some()
        {
            return Err(ParseError {
                status: 400,
                code: "invalid_headers",
                message: "Las cabeceras no son válidas o están duplicadas.",
            });
        }
    }
    if headers.contains_key("transfer-encoding") {
        return Err(ParseError {
            status: 400,
            code: "unsupported_transfer_encoding",
            message: "El puente local solo acepta Content-Length.",
        });
    }
    let content_length = headers
        .get("content-length")
        .map(|value| value.parse::<usize>())
        .transpose()
        .map_err(|_| ParseError {
            status: 400,
            code: "invalid_content_length",
            message: "Content-Length no es válido.",
        })?
        .unwrap_or(0);
    let body_start = end + 4;
    if content_length > MAX_BODY_BYTES {
        if content_length <= MAX_REJECTED_BODY_DRAIN_BYTES {
            let mut remaining =
                content_length.saturating_sub(bytes.len().saturating_sub(body_start));
            while remaining > 0 {
                let read_length = remaining.min(chunk.len());
                match reader.read(&mut chunk[..read_length]) {
                    Ok(0) | Err(_) => break,
                    Ok(count) => remaining -= count,
                }
            }
        }
        return Err(ParseError {
            status: 413,
            code: "body_too_large",
            message: "El cuerpo supera el límite de 64 KiB.",
        });
    }
    if bytes.len().saturating_sub(body_start) > content_length {
        return Err(ParseError {
            status: 400,
            code: "unexpected_bytes",
            message: "La solicitud contiene bytes adicionales.",
        });
    }
    while bytes.len() - body_start < content_length {
        let remaining = content_length - (bytes.len() - body_start);
        let read_length = remaining.min(chunk.len());
        let count = reader
            .read(&mut chunk[..read_length])
            .map_err(|_| ParseError {
                status: 400,
                code: "read_failed",
                message: "No se pudo leer la solicitud local.",
            })?;
        if count == 0 {
            return Err(ParseError {
                status: 400,
                code: "incomplete_body",
                message: "El cuerpo de la solicitud está incompleto.",
            });
        }
        bytes.extend_from_slice(&chunk[..count]);
    }
    Ok(HttpRequest {
        method,
        path,
        query,
        headers,
        body: bytes[body_start..].to_vec(),
    })
}

#[derive(Debug)]
enum BackendError {
    NotFound(String),
    Conflict(String),
    Internal(String),
}

trait BridgeBackend: Send + Sync {
    fn open_record(&self, _kind: &str, _id: &str) -> Result<Value, BackendError> {
        Err(BackendError::Internal(
            "La ventana de Appa no está disponible.".into(),
        ))
    }
    fn revision(&self) -> Result<i64, BackendError> {
        Ok(0)
    }
    fn save_delivery(
        &self,
        _input: DeliveryRequest,
        _fingerprint: &str,
    ) -> Result<Value, BackendError> {
        Err(BackendError::Internal(
            "Este puente no puede guardar entregas.".into(),
        ))
    }
    fn reschedule(&self, _input: RescheduleRequest, _hash: &str) -> Result<Value, BackendError> {
        Err(BackendError::Internal("Este puente no puede mover bloques.".into()))
    }
    fn list_tasks(&self, include_completed: bool, limit: usize)
        -> Result<Vec<Value>, BackendError>;
    fn create_task(
        &self,
        input: CreateTaskRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
    fn set_task_completed(&self, id: &str, completed: bool) -> Result<Value, BackendError>;
    fn list_projects(
        &self,
        include_archived: bool,
        limit: usize,
    ) -> Result<Vec<Value>, BackendError>;
    fn create_project(
        &self,
        input: CreateProjectRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
    fn list_calendar(&self, limit: usize) -> Result<Vec<Value>, BackendError>;
    fn create_calendar_event(
        &self,
        input: CreateCalendarRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
    fn list_inbox(&self, include_archived: bool, limit: usize) -> Result<Vec<Value>, BackendError>;
    fn create_inbox_item(
        &self,
        input: CreateInboxRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
    fn list_focus(&self, limit: usize) -> Result<Vec<Value>, BackendError>;
    fn start_focus(
        &self,
        input: StartFocusRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
    fn send_notification(
        &self,
        input: CreateNotificationRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError>;
}

struct CommandBackend {
    mutation_lock: Mutex<()>,
    app: AppHandle,
}

static OPEN_RECORD: Mutex<Option<Value>> = Mutex::new(None);

#[tauri::command]
pub fn take_jarvis_record() -> Option<Value> {
    OPEN_RECORD.lock().ok()?.take()
}

impl CommandBackend {
    fn new(app: AppHandle) -> Self {
        Self {
            mutation_lock: Mutex::new(()),
            app,
        }
    }

    fn notify_changed(&self, resource: &str, operation: &str, value: &Value) {
        let id = value.get("id").and_then(Value::as_str).unwrap_or_default();
        let _ = self.app.emit(
            "appa-data-changed",
            json!({
                "resource": resource,
                "operation": operation,
                "id": id
            }),
        );
    }

    fn idempotent<F>(
        &self,
        key: Option<&str>,
        operation: &str,
        fingerprint: &str,
        action: F,
    ) -> Result<Value, BackendError>
    where
        F: FnOnce() -> Result<Value, BackendError>,
    {
        let _guard = self
            .mutation_lock
            .lock()
            .map_err(|_| BackendError::Internal("El coordinador de Appa no responde.".into()))?;
        if let Some(key) = key {
            if let Some(response) =
                resolve_cached_response(load_idempotent_response(key)?, operation, fingerprint)?
            {
                return Ok(response);
            }
        }
        let response = action()?;
        if let Some(key) = key {
            store_idempotent_response(key, operation, fingerprint, &response)?;
        }
        Ok(response)
    }
}

fn resolve_cached_response(
    stored: Option<(String, String, Value)>,
    operation: &str,
    fingerprint: &str,
) -> Result<Option<Value>, BackendError> {
    let Some((stored_operation, stored_fingerprint, response)) = stored else {
        return Ok(None);
    };
    if stored_operation != operation || stored_fingerprint != fingerprint {
        return Err(BackendError::Conflict(
            "La clave de idempotencia ya se usó con otra operación.".to_string(),
        ));
    }
    Ok(Some(response))
}

fn load_idempotent_response(key: &str) -> Result<Option<(String, String, Value)>, BackendError> {
    let conn = database::open_connection().map_err(BackendError::Internal)?;
    load_idempotent_response_from(&conn, key)
}

fn load_idempotent_response_from(
    conn: &rusqlite::Connection,
    key: &str,
) -> Result<Option<(String, String, Value)>, BackendError> {
    let stored = conn
        .query_row(
            "SELECT operation, fingerprint, response_json
             FROM jarvis_bridge_requests WHERE request_key = ?1",
            params![key],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .optional()
        .map_err(|error| BackendError::Internal(error.to_string()))?;
    stored
        .map(|(operation, fingerprint, raw)| {
            serde_json::from_str(&raw)
                .map(|value| (operation, fingerprint, value))
                .map_err(|error| BackendError::Internal(error.to_string()))
        })
        .transpose()
}

fn store_idempotent_response(
    key: &str,
    operation: &str,
    fingerprint: &str,
    response: &Value,
) -> Result<(), BackendError> {
    let conn = database::open_connection().map_err(BackendError::Internal)?;
    store_idempotent_response_on(&conn, key, operation, fingerprint, response)
}

fn store_idempotent_response_on(
    conn: &rusqlite::Connection,
    key: &str,
    operation: &str,
    fingerprint: &str,
    response: &Value,
) -> Result<(), BackendError> {
    conn.execute(
        "INSERT INTO jarvis_bridge_requests
         (request_key, operation, fingerprint, response_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            key,
            operation,
            fingerprint,
            response.to_string(),
            Utc::now().to_rfc3339()
        ],
    )
    .map_err(|error| BackendError::Internal(error.to_string()))?;
    Ok(())
}

fn clipped(value: &str, limit: usize) -> String {
    value.chars().take(limit).collect()
}

fn task_value(task: commands::Task) -> Value {
    let notes = clipped(task.description.as_deref().unwrap_or(""), 4_000);
    json!({
        "id": task.id,
        "title": clipped(&task.title, 300),
        "notes": notes,
        "description": notes,
        "due": task.due_date,
        "due_date": task.due_date,
        "reminder_at": task.reminder_at,
        "project_id": task.project_id,
        "priority": task.priority,
        "category": task.category,
        "completed": task.completed,
        "source": "appa",
        "created_at": task.created_at,
        "updated_at": task.updated_at
    })
}

fn project_value(project: commands::Project) -> Value {
    json!({
        "id": project.id,
        "name": clipped(&project.name, 300),
        "description": clipped(project.description.as_deref().unwrap_or(""), 4_000),
        "status": project.status,
        "target_date": project.target_date,
        "created_at": project.created_at,
        "updated_at": project.updated_at
    })
}

fn calendar_value(event: commands::CalendarEvent) -> Value {
    json!({
        "id": event.id,
        "title": clipped(&event.title, 300),
        "description": clipped(event.description.as_deref().unwrap_or(""), 4_000),
        "start_at": event.start_at,
        "end_at": event.end_at,
        "source_type": event.source_type,
        "source_id": event.source_id,
        "completed": event.completed,
        "created_at": event.created_at,
        "updated_at": event.updated_at
    })
}

fn inbox_value(item: commands::InboxItem) -> Value {
    json!({
        "id": item.id,
        "text": clipped(&item.text, 4_000),
        "source": item.source,
        "archived": item.archived,
        "created_at": item.created_at,
        "updated_at": item.updated_at
    })
}

fn focus_value(session: commands::FocusSession) -> Value {
    let remaining_seconds = if session.status == "active" {
        session
            .planned_end_at
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .map(|planned| {
                (planned.with_timezone(&Utc) - Utc::now())
                    .num_seconds()
                    .max(0)
                    .min(session.duration_minutes.saturating_mul(60))
            })
            .unwrap_or(session.remaining_seconds.max(0))
    } else {
        session.remaining_seconds.max(0)
    };
    json!({
        "id": session.id,
        "task_id": session.task_id,
        "task_title": session.task_title,
        "duration_minutes": session.duration_minutes,
        "remaining_seconds": remaining_seconds,
        "status": session.status,
        "started_at": session.started_at,
        "planned_end_at": session.planned_end_at,
        "paused_at": session.paused_at,
        "paused_seconds": session.paused_seconds,
        "ended_at": session.ended_at,
        "completed": session.completed
    })
}

impl BridgeBackend for CommandBackend {
    fn open_record(&self, kind: &str, id: &str) -> Result<Value, BackendError> {
        use tauri::Manager;
        commands::jarvis_record(kind.to_owned(), id.to_owned()).map_err(BackendError::NotFound)?;
        let window = self.app.get_webview_window("main").ok_or_else(|| {
            BackendError::Internal("La ventana de Appa no está disponible.".into())
        })?;
        *OPEN_RECORD
            .lock()
            .map_err(|_| BackendError::Internal("Appa no pudo abrir la ficha.".into()))? =
            Some(json!({"kind": kind, "id": id}));
        window
            .show()
            .map_err(|error| BackendError::Internal(error.to_string()))?;
        let _ = window.set_focus();
        let _ = self.app.emit("appa-jarvis-record", ());
        Ok(json!({"opened": true}))
    }
    fn revision(&self) -> Result<i64, BackendError> {
        database::open_connection()
            .map_err(BackendError::Internal)?
            .query_row("SELECT revision FROM jarvis_sync WHERE id=1", [], |row| {
                row.get(0)
            })
            .map_err(|error| BackendError::Internal(error.to_string()))
    }

    fn save_delivery(
        &self,
        input: DeliveryRequest,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let result = save_delivery_transaction(input, fingerprint)?;
        self.notify_changed("tasks", "created", &result["task"]);
        self.notify_changed("calendar", "created", &Value::Null);
        Ok(result)
    }
    fn reschedule(&self, input: RescheduleRequest, hash: &str) -> Result<Value, BackendError> {
        let mut conn = database::open_connection().map_err(BackendError::Internal)?;
        let result = reschedule_on(&mut conn, input, hash)?;
        self.notify_changed("calendar", "updated", &Value::Null);
        Ok(result)
    }
    fn list_tasks(
        &self,
        include_completed: bool,
        limit: usize,
    ) -> Result<Vec<Value>, BackendError> {
        commands::get_tasks()
            .map_err(BackendError::Internal)
            .map(|tasks| {
                tasks
                    .into_iter()
                    .filter(|task| include_completed || !task.completed)
                    .take(limit)
                    .map(task_value)
                    .collect()
            })
    }

    fn create_task(
        &self,
        input: CreateTaskRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let response = self.idempotent(idempotency_key, "tasks.create", fingerprint, || {
            commands::create_task(commands::TaskInput {
                title: input.title,
                description: input.notes,
                due_date: input.due,
                reminder_at: input.reminder_at,
                project_id: input.project_id,
                priority: input.priority,
                category: input.category,
            })
            .map(task_value)
            .map_err(BackendError::Internal)
        })?;
        self.notify_changed("tasks", "created", &response);
        Ok(response)
    }

    fn set_task_completed(&self, id: &str, completed: bool) -> Result<Value, BackendError> {
        if !commands::get_tasks()
            .map_err(BackendError::Internal)?
            .iter()
            .any(|task| task.id == id)
        {
            return Err(BackendError::NotFound(
                "No se encontró la tarea solicitada.".to_string(),
            ));
        }
        let response = commands::toggle_task(id.to_string(), completed)
            .map(task_value)
            .map_err(BackendError::Internal)?;
        self.notify_changed(
            "tasks",
            if completed { "completed" } else { "reopened" },
            &response,
        );
        Ok(response)
    }

    fn list_projects(
        &self,
        include_archived: bool,
        limit: usize,
    ) -> Result<Vec<Value>, BackendError> {
        commands::get_projects()
            .map_err(BackendError::Internal)
            .map(|projects| {
                projects
                    .into_iter()
                    .filter(|project| include_archived || project.status != "archived")
                    .take(limit)
                    .map(project_value)
                    .collect()
            })
    }

    fn create_project(
        &self,
        input: CreateProjectRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let response = self.idempotent(idempotency_key, "projects.create", fingerprint, || {
            commands::save_project(
                None,
                commands::ProjectInput {
                    name: input.name,
                    description: input.description,
                    status: Some(input.status),
                    target_date: input.target_date,
                },
            )
            .map(project_value)
            .map_err(BackendError::Internal)
        })?;
        self.notify_changed("projects", "created", &response);
        Ok(response)
    }

    fn list_calendar(&self, limit: usize) -> Result<Vec<Value>, BackendError> {
        commands::get_calendar_events()
            .map_err(BackendError::Internal)
            .map(|events| events.into_iter().take(limit).map(calendar_value).collect())
    }

    fn create_calendar_event(
        &self,
        input: CreateCalendarRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let response = self.idempotent(idempotency_key, "calendar.create", fingerprint, || {
            commands::save_calendar_event(
                None,
                commands::CalendarEventInput {
                    title: input.title,
                    description: input.description,
                    start_at: input.start_at,
                    end_at: input.end_at,
                },
            )
            .map(calendar_value)
            .map_err(BackendError::Internal)
        })?;
        self.notify_changed("calendar", "created", &response);
        Ok(response)
    }

    fn list_inbox(&self, include_archived: bool, limit: usize) -> Result<Vec<Value>, BackendError> {
        commands::get_inbox_items(Some(include_archived))
            .map_err(BackendError::Internal)
            .map(|items| items.into_iter().take(limit).map(inbox_value).collect())
    }

    fn create_inbox_item(
        &self,
        input: CreateInboxRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let response = self.idempotent(idempotency_key, "inbox.create", fingerprint, || {
            commands::create_inbox_item(input.text, Some("jarvis".to_string()))
                .map(inbox_value)
                .map_err(BackendError::Internal)
        })?;
        self.notify_changed("inbox", "created", &response);
        Ok(response)
    }

    fn list_focus(&self, limit: usize) -> Result<Vec<Value>, BackendError> {
        commands::get_focus_sessions()
            .map_err(BackendError::Internal)
            .map(|sessions| sessions.into_iter().take(limit).map(focus_value).collect())
    }

    fn start_focus(
        &self,
        input: StartFocusRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        let response = self.idempotent(idempotency_key, "focus.start", fingerprint, || {
            commands::start_focus_session(input.task_id, input.task_title, input.duration_minutes)
                .map(focus_value)
                .map_err(BackendError::Internal)
        })?;
        self.notify_changed("focus", "started", &response);
        Ok(response)
    }

    fn send_notification(
        &self,
        input: CreateNotificationRequest,
        idempotency_key: Option<&str>,
        fingerprint: &str,
    ) -> Result<Value, BackendError> {
        self.idempotent(idempotency_key, "notifications.send", fingerprint, || {
            commands::send_native_notification(self.app.clone(), input.title, input.body)
                .map_err(BackendError::Internal)?;
            Ok(json!({ "delivered": true }))
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateTaskRequest {
    title: String,
    #[serde(default, alias = "description")]
    notes: Option<String>,
    #[serde(default, alias = "due_date", alias = "dueDate")]
    due: Option<String>,
    #[serde(default, alias = "reminderAt")]
    reminder_at: Option<String>,
    #[serde(default, alias = "projectId")]
    project_id: Option<String>,
    #[serde(default = "default_priority")]
    priority: String,
    #[serde(default = "default_category")]
    category: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct TaskPatchRequest {
    completed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateProjectRequest {
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default = "default_project_status")]
    status: String,
    #[serde(default, alias = "targetDate")]
    target_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateCalendarRequest {
    title: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(alias = "startAt")]
    start_at: String,
    #[serde(default, alias = "endAt")]
    end_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DeliveryRequest {
    id: String,
    task: CreateTaskRequest,
    events: Vec<CreateCalendarRequest>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RescheduleRequest {
    id: String,
    moves: Vec<BlockMove>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct BlockMove {
    id: String,
    expected_updated_at: String,
    start_at: String,
    end_at: String,
}

fn validate_reschedule(input: RescheduleRequest) -> Result<RescheduleRequest, HttpResponse> {
    let mut ids = std::collections::HashSet::new();
    if input.id.len() != 32 || !input.id.bytes().all(|b| b.is_ascii_hexdigit())
        || input.moves.is_empty() || input.moves.len() > 8
        || input.moves.iter().any(|item| {
            !valid_identifier(&item.id) || !ids.insert(&item.id)
                || !is_datetime(&item.expected_updated_at)
                || !is_datetime(&item.start_at) || !is_datetime(&item.end_at)
        })
    {
        return Err(HttpResponse::error(400, "invalid_input", "Propuesta de horario inválida."));
    }
    Ok(input)
}

fn reschedule_on(
    conn: &mut rusqlite::Connection,
    input: RescheduleRequest,
    hash: &str,
) -> Result<Value, BackendError> {
    let sql_error = |error: rusqlite::Error| BackendError::Internal(error.to_string());
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(sql_error)?;
    let key = format!("reschedule:{}", input.id);
    if let Some(value) = resolve_cached_response(
        load_idempotent_response_from(&tx, &key)?, "calendar.reschedule", hash,
    )? {
        return Ok(value);
    }
    let now = Utc::now().to_rfc3339();
    let mut event_ids = Vec::new();
    for item in &input.moves {
        let updated = tx.execute(
            "UPDATE calendar_events SET start_at=?3,end_at=?4,updated_at=?5
             WHERE id=?1 AND updated_at=?2 AND completed=0 AND source_type='manual'
               AND EXISTS(SELECT 1 FROM tasks WHERE tasks.id=calendar_events.source_id)
               AND julianday(start_at) > julianday(?5) AND julianday(?3) > julianday(?5)
               AND julianday(?4) > julianday(?3)
               AND abs((julianday(?4)-julianday(?3))-(julianday(end_at)-julianday(start_at))) < 0.000001",
            params![item.id, item.expected_updated_at, item.start_at, item.end_at, now],
        ).map_err(sql_error)?;
        if updated != 1 {
            return Err(BackendError::Conflict("El bloque original cambió.".into()));
        }
        event_ids.push(item.id.clone());
    }
    for item in &input.moves {
        let overlaps: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM calendar_events WHERE completed=0 AND id<>?1
             AND julianday(start_at)<julianday(?3)
             AND julianday(COALESCE(end_at,start_at,?2))>julianday(?2))",
            params![item.id, item.start_at, item.end_at], |row| row.get(0),
        ).map_err(sql_error)?;
        if overlaps {
            return Err(BackendError::Conflict("El nuevo horario se cruza con otro bloque.".into()));
        }
    }
    let value = json!({"event_ids": event_ids});
    store_idempotent_response_on(&tx, &key, "calendar.reschedule", hash, &value)?;
    tx.commit().map_err(sql_error)?;
    Ok(value)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RecordTarget {
    kind: String,
    id: String,
}

fn validate_delivery(mut input: DeliveryRequest) -> Result<DeliveryRequest, HttpResponse> {
    if input.id.len() != 32
        || !input.id.bytes().all(|b| b.is_ascii_hexdigit())
        || input.events.len() > 12
        || input.task.reminder_at.is_some()
    {
        return Err(HttpResponse::error(
            400,
            "invalid_delivery",
            "Plan de entrega inválido.",
        ));
    }
    input.task = validate_task(input.task)?;
    input.events = input
        .events
        .into_iter()
        .map(validate_calendar)
        .collect::<Result<_, _>>()?;
    Ok(input)
}

fn save_delivery_transaction(input: DeliveryRequest, hash: &str) -> Result<Value, BackendError> {
    let mut conn = database::open_connection().map_err(BackendError::Internal)?;
    save_delivery_on(&mut conn, input, hash)
}

fn save_delivery_on(
    conn: &mut rusqlite::Connection,
    input: DeliveryRequest,
    hash: &str,
) -> Result<Value, BackendError> {
    let sql_error = |error: rusqlite::Error| BackendError::Internal(error.to_string());
    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(sql_error)?;
    let key = format!("delivery:{}", input.id);
    if let Some(value) = resolve_cached_response(
        load_idempotent_response_from(&tx, &key)?,
        "delivery.save",
        hash,
    )? {
        return Ok(value);
    }
    let now = Utc::now().to_rfc3339();
    let task = input.task;
    let task_id = Uuid::new_v4().to_string();
    tx.execute(
        "INSERT INTO tasks(id,title,description,due_date,project_id,priority,category,completed,created_at,updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,0,?8,?8)",
        params![task_id, task.title, task.notes, task.due, task.project_id, task.priority, task.category, now],
    ).map_err(sql_error)?;
    let mut event_ids = Vec::new();
    for event in input.events {
        let overlaps: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM calendar_events WHERE completed=0
             AND julianday(start_at) < julianday(?2)
             AND julianday(COALESCE(end_at,start_at)) > julianday(?1))",
                params![event.start_at, event.end_at],
                |row| row.get(0),
            )
            .map_err(sql_error)?;
        if overlaps {
            return Err(BackendError::Conflict(
                "Un bloque ya está ocupado en la agenda de Appa.".into(),
            ));
        }
        let event_id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO calendar_events(id,title,description,start_at,end_at,source_type,source_id,completed,created_at,updated_at)
             VALUES (?1,?2,?3,?4,?5,'manual',?6,0,?7,?7)",
            params![event_id, event.title, event.description, event.start_at, event.end_at, task_id, now],
        ).map_err(sql_error)?;
        event_ids.push(event_id);
    }
    let value = json!({"task":{"id": task_id, "title":task.title}, "event_ids": event_ids});
    store_idempotent_response_on(&tx, &key, "delivery.save", hash, &value)?;
    tx.commit().map_err(sql_error)?;
    Ok(value)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateInboxRequest {
    text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StartFocusRequest {
    #[serde(default, alias = "taskId")]
    task_id: Option<String>,
    #[serde(default, alias = "taskTitle")]
    task_title: Option<String>,
    #[serde(default = "default_focus_minutes", alias = "durationMinutes")]
    duration_minutes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateNotificationRequest {
    title: String,
    body: String,
}

fn default_priority() -> String {
    "media".to_string()
}

fn default_category() -> String {
    "personal".to_string()
}

fn default_project_status() -> String {
    "active".to_string()
}

fn default_focus_minutes() -> i64 {
    25
}

fn clean_required(value: String, field: &str, max: usize) -> Result<String, HttpResponse> {
    let cleaned = value.trim().to_string();
    if cleaned.is_empty()
        || cleaned.chars().count() > max
        || cleaned.chars().any(|character| character.is_control())
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            format!("El campo {field} no es válido."),
        ));
    }
    Ok(cleaned)
}

fn clean_optional(
    value: Option<String>,
    field: &str,
    max: usize,
) -> Result<Option<String>, HttpResponse> {
    value
        .map(|value| {
            let cleaned = value.trim().to_string();
            if cleaned.chars().count() > max
                || cleaned.chars().any(|character| {
                    character.is_control() && character != '\n' && character != '\t'
                })
            {
                Err(HttpResponse::error(
                    400,
                    "invalid_input",
                    format!("El campo {field} no es válido."),
                ))
            } else if cleaned.is_empty() {
                Ok(None)
            } else {
                Ok(Some(cleaned))
            }
        })
        .transpose()
        .map(Option::flatten)
}

fn clean_multiline_required(
    value: String,
    field: &str,
    max: usize,
) -> Result<String, HttpResponse> {
    let cleaned = value.trim().to_string();
    if cleaned.is_empty()
        || cleaned.chars().count() > max
        || cleaned
            .chars()
            .any(|character| character.is_control() && character != '\n' && character != '\t')
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            format!("El campo {field} no es válido."),
        ));
    }
    Ok(cleaned)
}

fn validate_focus(mut input: StartFocusRequest) -> Result<StartFocusRequest, HttpResponse> {
    input.task_id = clean_optional(input.task_id, "tarea", 128)?;
    input.task_title = input
        .task_title
        .map(|title| clean_required(title, "título de tarea", 300))
        .transpose()?;
    if !(5..=180).contains(&input.duration_minutes)
        || input
            .task_id
            .as_deref()
            .is_some_and(|value| !valid_identifier(value))
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            "Focus debe durar entre 5 y 180 minutos y usar una tarea válida.",
        ));
    }
    Ok(input)
}

fn validate_notification(
    mut input: CreateNotificationRequest,
) -> Result<CreateNotificationRequest, HttpResponse> {
    input.title = clean_required(input.title, "título del aviso", 120)?;
    input.body = clean_required(input.body, "contenido del aviso", 500)?;
    Ok(input)
}

fn is_date(value: &str) -> bool {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok()
}

fn is_datetime(value: &str) -> bool {
    DateTime::parse_from_rfc3339(value).is_ok()
}

fn valid_identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
}

fn validate_task(mut input: CreateTaskRequest) -> Result<CreateTaskRequest, HttpResponse> {
    input.title = clean_required(input.title, "título", 300)?;
    input.notes = clean_optional(input.notes, "notas", 4_000)?;
    input.due = clean_optional(input.due, "fecha", 80)?;
    input.reminder_at = clean_optional(input.reminder_at, "recordatorio", 80)?;
    input.project_id = clean_optional(input.project_id, "proyecto", 128)?;
    if input
        .due
        .as_deref()
        .is_some_and(|value| !is_date(value) && !is_datetime(value))
        || input
            .reminder_at
            .as_deref()
            .is_some_and(|value| !is_datetime(value))
        || input
            .project_id
            .as_deref()
            .is_some_and(|value| !valid_identifier(value))
        || !matches!(input.priority.as_str(), "baja" | "media" | "alta")
        || !matches!(
            input.category.as_str(),
            "universidad" | "personal" | "trabajo" | "finanzas" | "salud" | "otros"
        )
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            "La fecha, prioridad, categoría o proyecto de la tarea no es válido.",
        ));
    }
    Ok(input)
}

fn validate_project(mut input: CreateProjectRequest) -> Result<CreateProjectRequest, HttpResponse> {
    input.name = clean_required(input.name, "nombre", 300)?;
    input.description = clean_optional(input.description, "descripción", 4_000)?;
    input.target_date = clean_optional(input.target_date, "fecha objetivo", 80)?;
    if !matches!(
        input.status.as_str(),
        "active" | "paused" | "completed" | "archived"
    ) || input
        .target_date
        .as_deref()
        .is_some_and(|value| !is_date(value) && !is_datetime(value))
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            "El estado o la fecha objetivo del proyecto no es válido.",
        ));
    }
    Ok(input)
}

fn validate_calendar(
    mut input: CreateCalendarRequest,
) -> Result<CreateCalendarRequest, HttpResponse> {
    input.title = clean_required(input.title, "título", 300)?;
    input.description = clean_optional(input.description, "descripción", 4_000)?;
    input.start_at = clean_required(input.start_at, "inicio", 80)?;
    input.end_at = clean_optional(input.end_at, "fin", 80)?;
    if !is_datetime(&input.start_at)
        || input
            .end_at
            .as_deref()
            .is_some_and(|value| !is_datetime(value))
    {
        return Err(HttpResponse::error(
            400,
            "invalid_input",
            "Las fechas del evento deben usar ISO 8601 con zona horaria.",
        ));
    }
    if let Some(end_at) = input.end_at.as_deref() {
        let start = DateTime::parse_from_rfc3339(&input.start_at).expect("validated start");
        let end = DateTime::parse_from_rfc3339(end_at).expect("validated end");
        if end < start {
            return Err(HttpResponse::error(
                400,
                "invalid_input",
                "El fin del evento no puede ser anterior al inicio.",
            ));
        }
    }
    Ok(input)
}

fn parse_json<T: for<'de> Deserialize<'de>>(request: &HttpRequest) -> Result<T, HttpResponse> {
    if request.body.is_empty() {
        return Err(HttpResponse::error(
            400,
            "missing_body",
            "La solicitud necesita un cuerpo JSON.",
        ));
    }
    if request
        .headers
        .get("content-type")
        .is_some_and(|value| !value.to_ascii_lowercase().starts_with("application/json"))
    {
        return Err(HttpResponse::error(
            415,
            "unsupported_media_type",
            "El cuerpo debe usar application/json.",
        ));
    }
    serde_json::from_slice(&request.body)
        .map_err(|_| HttpResponse::error(400, "invalid_json", "El cuerpo JSON no es válido."))
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    let mut difference = left.len() ^ right.len();
    let length = left.len().max(right.len());
    for index in 0..length {
        let left_byte = left.get(index).copied().unwrap_or(0);
        let right_byte = right.get(index).copied().unwrap_or(0);
        difference |= usize::from(left_byte ^ right_byte);
    }
    difference == 0
}

fn authorized(request: &HttpRequest, token: &str) -> bool {
    let expected = format!("Bearer {token}");
    request
        .headers
        .get("authorization")
        .is_some_and(|value| constant_time_equal(value.as_bytes(), expected.as_bytes()))
}

fn parse_bool(
    query: &HashMap<String, String>,
    key: &str,
    default: bool,
) -> Result<bool, HttpResponse> {
    match query.get(key).map(String::as_str) {
        None => Ok(default),
        Some("true" | "1") => Ok(true),
        Some("false" | "0") => Ok(false),
        Some(_) => Err(HttpResponse::error(
            400,
            "invalid_query",
            format!("El parámetro {key} debe ser true o false."),
        )),
    }
}

fn parse_limit(query: &HashMap<String, String>) -> Result<usize, HttpResponse> {
    match query.get("limit") {
        None => Ok(DEFAULT_LIMIT),
        Some(value) => value
            .parse::<usize>()
            .ok()
            .filter(|limit| (1..=MAX_LIMIT).contains(limit))
            .ok_or_else(|| {
                HttpResponse::error(400, "invalid_query", "El límite debe estar entre 1 y 500.")
            }),
    }
}

fn idempotency_key(request: &HttpRequest) -> Result<Option<&str>, HttpResponse> {
    let key = request
        .headers
        .get("idempotency-key")
        .or_else(|| request.headers.get("x-idempotency-key"));
    if let Some(key) = key {
        if !(8..=128).contains(&key.len())
            || !key
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
        {
            return Err(HttpResponse::error(
                400,
                "invalid_idempotency_key",
                "La clave de idempotencia no es válida.",
            ));
        }
    }
    Ok(key.map(String::as_str))
}

fn fingerprint<T: Serialize>(value: &T) -> String {
    let bytes = serde_json::to_vec(value).unwrap_or_default();
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn backend_response(result: Result<Value, BackendError>, created: bool) -> HttpResponse {
    match result {
        Ok(value) if created => HttpResponse::created(value),
        Ok(value) => HttpResponse::ok(value),
        Err(BackendError::NotFound(message)) => HttpResponse::error(404, "not_found", message),
        Err(BackendError::Conflict(message)) => HttpResponse::error(409, "conflict", message),
        Err(BackendError::Internal(_message)) => HttpResponse::error(
            500,
            "storage_error",
            "Appa no pudo completar la operación local.",
        ),
    }
}

fn normalized_path(path: &str) -> &str {
    let path = path.strip_prefix("/v1").unwrap_or(path);
    if path.len() > 1 {
        path.strip_suffix('/').unwrap_or(path)
    } else {
        path
    }
}

fn handle_request(request: HttpRequest, backend: &dyn BridgeBackend, token: &str) -> HttpResponse {
    if !authorized(&request, token) {
        let mut response =
            HttpResponse::error(401, "unauthorized", "El token local de Appa no es válido.");
        response
            .headers
            .push(("WWW-Authenticate".to_string(), "Bearer".to_string()));
        return response;
    }
    let path = normalized_path(&request.path);
    match (request.method.as_str(), path) {
        ("GET", "/health") => HttpResponse::ok(json!({
            "status": "ok",
            "service": "appa-jarvis-bridge",
            "api_version": API_VERSION,
            "capabilities": CAPABILITIES,
            "time": Utc::now().to_rfc3339()
        })),
        ("GET", "/capabilities") => HttpResponse::ok(json!({
            "api_version": API_VERSION,
            "capabilities": CAPABILITIES,
            "limits": {
                "max_body_bytes": MAX_BODY_BYTES,
                "max_list_items": MAX_LIMIT
            }
        })),
        ("GET", "/sync/version") => backend_response(
            backend
                .revision()
                .map(|revision| json!({"revision": revision})),
            false,
        ),
        ("POST", "/navigation") => {
            let target = match parse_json::<RecordTarget>(&request) {
                Ok(value)
                    if matches!(value.kind.as_str(), "tasks" | "projects" | "calendar")
                        && valid_identifier(&value.id) =>
                {
                    value
                }
                Ok(_) => return HttpResponse::error(400, "invalid_target", "Ficha inválida."),
                Err(response) => return response,
            };
            backend_response(backend.open_record(&target.kind, &target.id), false)
        }
        ("POST", "/delivery") => {
            let input = match parse_json::<DeliveryRequest>(&request).and_then(validate_delivery) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(backend.save_delivery(input, &body_fingerprint), true)
        }
        ("POST", "/calendar/reschedule") => {
            let input = match parse_json::<RescheduleRequest>(&request).and_then(validate_reschedule) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(backend.reschedule(input, &body_fingerprint), false)
        }
        ("GET", "/context") => {
            let tasks = match backend.list_tasks(false, 200) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let projects = match backend.list_projects(false, 200) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let events = match backend.list_calendar(200) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let inbox = match backend.list_inbox(false, 200) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let focus = match backend.list_focus(50) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let active_focus = focus.iter().find(|item| {
                matches!(
                    item.get("status").and_then(Value::as_str),
                    Some("active" | "paused")
                )
            });
            HttpResponse::ok(json!({
                "generated_at": Utc::now().to_rfc3339(),
                "counts": {
                    "open_tasks": tasks.len(),
                    "active_projects": projects.iter().filter(|item| {
                        item.get("status").and_then(Value::as_str) == Some("active")
                    }).count(),
                    "calendar_items": events.iter().filter(|item| {
                        item.get("completed").and_then(Value::as_bool) != Some(true)
                    }).count(),
                    "inbox_pending": inbox.len()
                },
                "tasks": tasks.into_iter().take(12).collect::<Vec<_>>(),
                "projects": projects.into_iter().filter(|item| {
                    item.get("status").and_then(Value::as_str) == Some("active")
                }).take(8).collect::<Vec<_>>(),
                "events": events.into_iter().filter(|item| {
                    item.get("completed").and_then(Value::as_bool) != Some(true)
                }).take(12).collect::<Vec<_>>(),
                "inbox": inbox.into_iter().take(8).collect::<Vec<_>>(),
                "focus": active_focus.cloned()
            }))
        }
        ("GET", "/tasks") => {
            let include_completed = match parse_bool(&request.query, "include_completed", false) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            match backend.list_tasks(include_completed, limit) {
                Ok(tasks) => HttpResponse::ok(json!({ "tasks": tasks })),
                Err(error) => backend_response(Err(error), false),
            }
        }
        ("POST", "/tasks") => {
            let input = match parse_json::<CreateTaskRequest>(&request).and_then(validate_task) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(backend.create_task(input, key, &body_fingerprint), true)
        }
        ("GET", "/projects") => {
            let include_archived = match parse_bool(&request.query, "include_archived", false) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            match backend.list_projects(include_archived, limit) {
                Ok(projects) => HttpResponse::ok(json!({ "projects": projects })),
                Err(error) => backend_response(Err(error), false),
            }
        }
        ("POST", "/projects") => {
            let input =
                match parse_json::<CreateProjectRequest>(&request).and_then(validate_project) {
                    Ok(value) => value,
                    Err(response) => return response,
                };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(backend.create_project(input, key, &body_fingerprint), true)
        }
        ("GET", "/calendar") | ("GET", "/calendar/events") => {
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            match backend.list_calendar(limit) {
                Ok(events) => HttpResponse::ok(json!({ "events": events })),
                Err(error) => backend_response(Err(error), false),
            }
        }
        ("POST", "/calendar") | ("POST", "/calendar/events") => {
            let input =
                match parse_json::<CreateCalendarRequest>(&request).and_then(validate_calendar) {
                    Ok(value) => value,
                    Err(response) => return response,
                };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(
                backend.create_calendar_event(input, key, &body_fingerprint),
                true,
            )
        }
        ("GET", "/agenda") => {
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let tasks = match backend.list_tasks(false, limit) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            let events = match backend.list_calendar(limit) {
                Ok(value) => value,
                Err(error) => return backend_response(Err(error), false),
            };
            HttpResponse::ok(json!({
                "tasks": tasks,
                "events": events,
                "generated_at": Utc::now().to_rfc3339()
            }))
        }
        ("GET", "/inbox") => {
            let include_archived = match parse_bool(&request.query, "include_archived", false) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            match backend.list_inbox(include_archived, limit) {
                Ok(items) => HttpResponse::ok(json!({ "items": items })),
                Err(error) => backend_response(Err(error), false),
            }
        }
        ("POST", "/inbox") => {
            let mut input = match parse_json::<CreateInboxRequest>(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            input.text = match clean_multiline_required(input.text, "texto", 4_000) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(
                backend.create_inbox_item(input, key, &body_fingerprint),
                true,
            )
        }
        ("GET", "/focus") => {
            let limit = match parse_limit(&request.query) {
                Ok(value) => value,
                Err(response) => return response,
            };
            match backend.list_focus(limit) {
                Ok(sessions) => HttpResponse::ok(json!({ "sessions": sessions })),
                Err(error) => backend_response(Err(error), false),
            }
        }
        ("POST", "/focus") => {
            let input = match parse_json::<StartFocusRequest>(&request).and_then(validate_focus) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(backend.start_focus(input, key, &body_fingerprint), true)
        }
        ("POST", "/notifications") => {
            let input = match parse_json::<CreateNotificationRequest>(&request)
                .and_then(validate_notification)
            {
                Ok(value) => value,
                Err(response) => return response,
            };
            let key = match idempotency_key(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            let body_fingerprint = fingerprint(&input);
            backend_response(
                backend.send_notification(input, key, &body_fingerprint),
                true,
            )
        }
        ("PATCH", _) if path.starts_with("/tasks/") => {
            let id = path.trim_start_matches("/tasks/");
            if !valid_identifier(id) || id.contains('/') {
                return HttpResponse::error(
                    400,
                    "invalid_task_id",
                    "El identificador de la tarea no es válido.",
                );
            }
            let input = match parse_json::<TaskPatchRequest>(&request) {
                Ok(value) => value,
                Err(response) => return response,
            };
            backend_response(backend.set_task_completed(id, input.completed), false)
        }
        (method, _)
            if matches!(
                path,
                "/health"
                    | "/capabilities"
                    | "/context"
                    | "/tasks"
                    | "/projects"
                    | "/calendar"
                    | "/calendar/events"
                    | "/agenda"
                    | "/inbox"
                    | "/focus"
                    | "/notifications"
            ) =>
        {
            HttpResponse::error(
                405,
                "method_not_allowed",
                format!("El método {method} no está permitido para esta ruta."),
            )
        }
        _ => HttpResponse::error(404, "not_found", "La ruta local no existe."),
    }
}

fn status_text(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        429 => "Too Many Requests",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

fn write_http_response(writer: &mut impl Write, response: HttpResponse) -> std::io::Result<()> {
    let body = serde_json::to_vec(&response.body).unwrap_or_else(|_| {
        b"{\"error\":{\"code\":\"serialization_error\",\"message\":\"Respuesta invalida.\"}}"
            .to_vec()
    });
    write!(
        writer,
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n",
        response.status,
        status_text(response.status),
        body.len()
    )?;
    for (name, value) in response.headers {
        write!(writer, "{name}: {value}\r\n")?;
    }
    writer.write_all(b"\r\n")?;
    writer.write_all(&body)?;
    writer.flush()
}

fn serve_connection(mut stream: TcpStream, backend: &dyn BridgeBackend, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let response = match read_http_request(&mut stream) {
        Ok(request) => handle_request(request, backend, token),
        Err(error) => HttpResponse::error(error.status, error.code, error.message),
    };
    let _ = write_http_response(&mut stream, response);
}

pub fn start(app: AppHandle) -> Result<(), String> {
    let descriptor = load_or_create_descriptor().inspect_err(|_| {
        set_status(false, "No se pudo preparar la credencial local de Jarvis.");
    })?;
    if !descriptor.enabled {
        set_status(
            false,
            "El puente local de Jarvis está desactivado en su descriptor.",
        );
        return Ok(());
    }
    let listener = TcpListener::bind((BRIDGE_HOST, BRIDGE_PORT)).map_err(|error| {
        let message = format!("El puerto local {BRIDGE_PORT} no está disponible: {error}");
        set_status(false, &message);
        message
    })?;
    let backend: Arc<dyn BridgeBackend> = Arc::new(CommandBackend::new(app));
    let active = Arc::new(AtomicUsize::new(0));
    thread::Builder::new()
        .name("appa-jarvis-bridge".to_string())
        .spawn(move || {
            for incoming in listener.incoming() {
                let Ok(mut stream) = incoming else {
                    continue;
                };
                if active.fetch_add(1, Ordering::AcqRel) >= MAX_ACTIVE_CONNECTIONS {
                    active.fetch_sub(1, Ordering::AcqRel);
                    let _ = write_http_response(
                        &mut stream,
                        HttpResponse::error(
                            429,
                            "busy",
                            "El puente local está procesando demasiadas solicitudes.",
                        ),
                    );
                    continue;
                }
                let backend = Arc::clone(&backend);
                let active_for_request = Arc::clone(&active);
                let active_on_failure = Arc::clone(&active);
                let token = descriptor.token.clone();
                if thread::Builder::new()
                    .name("appa-bridge-request".to_string())
                    .spawn(move || {
                        serve_connection(stream, backend.as_ref(), &token);
                        active_for_request.fetch_sub(1, Ordering::AcqRel);
                    })
                    .is_err()
                {
                    active_on_failure.fetch_sub(1, Ordering::AcqRel);
                }
            }
            set_status(false, "El puente local se detuvo.");
        })
        .map_err(|error| error.to_string())?;
    set_status(
        true,
        "Jarvis puede usar Appa mediante el puente local autenticado.",
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn delivery_rolls_back_and_retries_with_the_same_ids_after_reopen() {
        let path = std::env::temp_dir().join(format!("appa-delivery-{}.db", Uuid::new_v4()));
        let mut conn = rusqlite::Connection::open(&path).unwrap();
        database::init_schema(&conn).unwrap();
        let input: DeliveryRequest = serde_json::from_value(json!({
            "id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "task": {"title": "Entrega", "notes":"Fuente y pasos", "due":"2030-02-10"},
            "events": [
                {"title":"Preparación", "start_at":"2030-02-06T17:00:00-05:00", "end_at":"2030-02-06T18:00:00-05:00"},
                {"title":"Revisión", "start_at":"2030-02-08T17:00:00-05:00", "end_at":"2030-02-08T18:00:00-05:00"}
            ]
        })).unwrap();
        conn.execute_batch(
            "CREATE TRIGGER fail_review BEFORE INSERT ON calendar_events
            WHEN NEW.title='Revisión' BEGIN SELECT RAISE(ABORT,'fallo simulado'); END;",
        )
        .unwrap();
        assert!(save_delivery_on(&mut conn, input.clone(), "fixture").is_err());
        for table in ["tasks", "calendar_events", "jarvis_bridge_requests"] {
            let total: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .unwrap();
            assert_eq!(total, 0);
        }
        conn.execute_batch("DROP TRIGGER fail_review").unwrap();
        let saved = save_delivery_on(&mut conn, input.clone(), "fixture").unwrap();
        drop(conn);
        let mut conn = rusqlite::Connection::open(&path).unwrap();
        assert_eq!(
            save_delivery_on(&mut conn, input.clone(), "fixture").unwrap(),
            saved
        );
        assert!(matches!(
            save_delivery_on(&mut conn, input, "changed"),
            Err(BackendError::Conflict(_))
        ));
        let linked: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM calendar_events WHERE source_id=?1",
                [saved["task"]["id"].as_str().unwrap()],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(linked, 2);
        drop(conn);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn revisions_follow_local_writes_and_never_report_rolled_back_changes() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        database::init_schema(&conn).unwrap();
        let revision = || {
            conn.query_row("SELECT revision FROM jarvis_sync", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
        };
        let before = revision();
        conn.execute_batch("BEGIN;
          INSERT INTO projects(id,name,created_at,updated_at) VALUES('p','Proyecto','t','t');
          INSERT INTO tasks(id,title,project_id,created_at,updated_at) VALUES('t','Tarea','p','t','t');
          INSERT INTO calendar_events(id,title,start_at,created_at,updated_at) VALUES('e','Evento','2030-01-02','t','t');
          COMMIT;").unwrap();
        assert_eq!(revision(), before + 3);
        conn.execute_batch("BEGIN; UPDATE projects SET name='Editado' WHERE id='p'; ROLLBACK;")
            .unwrap();
        assert_eq!(revision(), before + 3);
        conn.execute_batch("UPDATE tasks SET completed=1 WHERE id='t'; UPDATE calendar_events SET title='Nuevo' WHERE id='e';
          UPDATE projects SET name='Valido' WHERE id='p';").unwrap();
        assert_eq!(revision(), before + 6);
    }

    #[test]
    fn reschedule_is_atomic_and_preserves_ids_and_task_links_on_retry() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        database::init_schema(&conn).unwrap();
        conn.execute_batch("
          INSERT INTO tasks(id,title,created_at,updated_at) VALUES('task','Física','t','t');
          INSERT INTO calendar_events(id,title,start_at,end_at,source_type,source_id,created_at,updated_at)
          VALUES
          ('a','Preparar','2099-01-02T09:00:00-05:00','2099-01-02T10:00:00-05:00','manual','task','t','2098-01-01T00:00:00Z'),
          ('b','Revisar','2099-01-03T09:00:00-05:00','2099-01-03T10:00:00-05:00','manual','task','t','2098-01-01T00:00:00Z'),
          ('class','Clase','2099-01-04T09:00:00-05:00','2099-01-04T10:00:00-05:00','manual',NULL,'t','2098-01-01T00:00:00Z');
        ").unwrap();
        let block = |id: &str, day| BlockMove {
            id: id.into(), expected_updated_at: "2098-01-01T00:00:00Z".into(),
            start_at: format!("2099-01-0{day}T09:00:00-05:00"),
            end_at: format!("2099-01-0{day}T10:00:00-05:00"),
        };
        let input = RescheduleRequest {id: "ab".repeat(16), moves: vec![block("a", 5), block("b", 4)]};
        assert!(matches!(reschedule_on(&mut conn, input.clone(), "bad"), Err(BackendError::Conflict(_))));
        let time = |conn: &rusqlite::Connection| conn.query_row(
            "SELECT start_at,source_id FROM calendar_events WHERE id='a'", [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        ).unwrap();
        assert_eq!(time(&conn), ("2099-01-02T09:00:00-05:00".into(), "task".into()));
        let input = RescheduleRequest {moves: vec![block("a", 5), block("b", 6)], ..input};
        let saved = reschedule_on(&mut conn, input.clone(), "good").unwrap();
        assert_eq!(saved, reschedule_on(&mut conn, input.clone(), "good").unwrap());
        assert!(matches!(reschedule_on(&mut conn, input, "different"), Err(BackendError::Conflict(_))));
        assert_eq!(saved["event_ids"], json!(["a","b"]));
        assert_eq!(time(&conn), ("2099-01-05T09:00:00-05:00".into(), "task".into()));
    }

    #[derive(Default)]
    struct MemoryBackend {
        tasks: Mutex<Vec<Value>>,
    }

    impl BridgeBackend for MemoryBackend {
        fn list_tasks(
            &self,
            include_completed: bool,
            limit: usize,
        ) -> Result<Vec<Value>, BackendError> {
            Ok(self
                .tasks
                .lock()
                .unwrap()
                .iter()
                .filter(|item| include_completed || !item["completed"].as_bool().unwrap_or(false))
                .take(limit)
                .cloned()
                .collect())
        }

        fn create_task(
            &self,
            input: CreateTaskRequest,
            _idempotency_key: Option<&str>,
            _fingerprint: &str,
        ) -> Result<Value, BackendError> {
            let item = json!({
                "id": "task-1",
                "title": input.title,
                "notes": input.notes.unwrap_or_default(),
                "due": input.due,
                "completed": false,
                "source": "appa",
                "created_at": "2026-08-10T00:00:00Z"
            });
            self.tasks.lock().unwrap().push(item.clone());
            Ok(item)
        }

        fn set_task_completed(&self, id: &str, completed: bool) -> Result<Value, BackendError> {
            let mut tasks = self.tasks.lock().unwrap();
            let Some(item) = tasks.iter_mut().find(|item| item["id"] == id) else {
                return Err(BackendError::NotFound("No existe".to_string()));
            };
            item["completed"] = Value::Bool(completed);
            Ok(item.clone())
        }

        fn list_projects(&self, _: bool, _: usize) -> Result<Vec<Value>, BackendError> {
            Ok(Vec::new())
        }

        fn create_project(
            &self,
            input: CreateProjectRequest,
            _: Option<&str>,
            _: &str,
        ) -> Result<Value, BackendError> {
            Ok(json!({ "id": "project-1", "name": input.name }))
        }

        fn list_calendar(&self, _: usize) -> Result<Vec<Value>, BackendError> {
            Ok(Vec::new())
        }

        fn create_calendar_event(
            &self,
            input: CreateCalendarRequest,
            _: Option<&str>,
            _: &str,
        ) -> Result<Value, BackendError> {
            Ok(json!({ "id": "event-1", "title": input.title }))
        }

        fn list_inbox(&self, _: bool, _: usize) -> Result<Vec<Value>, BackendError> {
            Ok(Vec::new())
        }

        fn create_inbox_item(
            &self,
            input: CreateInboxRequest,
            _: Option<&str>,
            _: &str,
        ) -> Result<Value, BackendError> {
            Ok(json!({ "id": "inbox-1", "text": input.text }))
        }

        fn list_focus(&self, _: usize) -> Result<Vec<Value>, BackendError> {
            Ok(Vec::new())
        }

        fn start_focus(
            &self,
            input: StartFocusRequest,
            _: Option<&str>,
            _: &str,
        ) -> Result<Value, BackendError> {
            Ok(json!({
                "id": "focus-1",
                "duration_minutes": input.duration_minutes,
                "status": "active"
            }))
        }

        fn send_notification(
            &self,
            input: CreateNotificationRequest,
            _: Option<&str>,
            _: &str,
        ) -> Result<Value, BackendError> {
            Ok(json!({
                "delivered": true,
                "title": input.title,
                "body": input.body
            }))
        }
    }

    fn request(method: &str, path: &str, body: Value) -> HttpRequest {
        HttpRequest {
            method: method.to_string(),
            path: path.to_string(),
            query: HashMap::new(),
            headers: HashMap::from([
                ("authorization".to_string(), "Bearer test-token".to_string()),
                ("content-type".to_string(), "application/json".to_string()),
            ]),
            body: if body.is_null() {
                Vec::new()
            } else {
                serde_json::to_vec(&body).unwrap()
            },
        }
    }

    #[test]
    fn health_requires_auth_and_never_echoes_token() {
        let backend = MemoryBackend::default();
        let mut unauthorized = request("GET", "/v1/health", Value::Null);
        unauthorized.headers.remove("authorization");
        assert_eq!(
            handle_request(unauthorized, &backend, "test-token").status,
            401
        );

        let response = handle_request(
            request("GET", "/v1/health", Value::Null),
            &backend,
            "test-token",
        );
        assert_eq!(response.status, 200);
        assert_eq!(response.body["api_version"], "v1");
        assert!(!response.body.to_string().contains("test-token"));
    }

    #[test]
    fn task_lifecycle_uses_natural_contract() {
        let backend = MemoryBackend::default();
        let created = handle_request(
            request(
                "POST",
                "/v1/tasks",
                json!({ "title": "Entregar proyecto", "notes": "USFQ", "priority": "alta" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(created.status, 201);
        assert_eq!(created.body["title"], "Entregar proyecto");

        let listed = handle_request(
            request("GET", "/tasks", Value::Null),
            &backend,
            "test-token",
        );
        assert_eq!(listed.body["tasks"].as_array().unwrap().len(), 1);

        let completed = handle_request(
            request("PATCH", "/v1/tasks/task-1", json!({ "completed": true })),
            &backend,
            "test-token",
        );
        assert_eq!(completed.status, 200);
        assert_eq!(completed.body["completed"], true);
    }

    #[test]
    fn context_combines_productivity_without_mutating_appa() {
        let backend = MemoryBackend::default();
        backend.tasks.lock().unwrap().push(json!({
            "id": "task-1",
            "title": "Probar Jarvis",
            "completed": false,
            "created_at": "2026-08-29T19:00:00Z"
        }));

        let response = handle_request(
            request("GET", "/v1/context", Value::Null),
            &backend,
            "test-token",
        );

        assert_eq!(response.status, 200);
        assert_eq!(response.body["counts"]["open_tasks"], 1);
        assert_eq!(response.body["tasks"][0]["title"], "Probar Jarvis");
        assert!(response.body["focus"].is_null());
    }

    #[test]
    fn rejects_oversized_or_ambiguous_requests() {
        let oversized = format!(
            "POST /v1/tasks HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            MAX_BODY_BYTES + 1
        );
        let error = read_http_request(&mut Cursor::new(oversized.into_bytes())).unwrap_err();
        assert_eq!(error.status, 413);

        let duplicate =
            b"GET /v1/health HTTP/1.1\r\nAuthorization: one\r\nAuthorization: two\r\n\r\n";
        let error = read_http_request(&mut Cursor::new(duplicate)).unwrap_err();
        assert_eq!(error.code, "invalid_headers");
    }

    #[test]
    fn drains_moderately_oversized_body_before_returning_413() {
        let body = vec![b'x'; MAX_BODY_BYTES + 1];
        let mut raw = format!(
            "POST /v1/tasks HTTP/1.1\r\nContent-Length: {}\r\n\r\n",
            body.len()
        )
        .into_bytes();
        raw.extend_from_slice(&body);
        let expected_position = raw.len() as u64;
        let mut cursor = Cursor::new(raw);

        let error = read_http_request(&mut cursor).unwrap_err();

        assert_eq!(error.status, 413);
        assert_eq!(cursor.position(), expected_position);
    }

    #[test]
    fn validates_dates_ranges_and_list_limits() {
        let backend = MemoryBackend::default();
        let bad_date = handle_request(
            request(
                "POST",
                "/tasks",
                json!({ "title": "Tarea", "due": "mañana" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(bad_date.status, 400);

        let mut too_many = request("GET", "/tasks", Value::Null);
        too_many
            .query
            .insert("limit".to_string(), "501".to_string());
        assert_eq!(handle_request(too_many, &backend, "test-token").status, 400);

        let reverse_event = handle_request(
            request(
                "POST",
                "/calendar/events",
                json!({
                    "title": "Clase",
                    "start_at": "2026-08-10T15:00:00-05:00",
                    "end_at": "2026-08-10T14:00:00-05:00"
                }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(reverse_event.status, 400);
    }

    #[test]
    fn rejects_path_traversal_and_unknown_fields() {
        assert!(parse_target("/v1/%2e%2e/secrets").is_err());
        let backend = MemoryBackend::default();
        let response = handle_request(
            request(
                "POST",
                "/tasks",
                json!({ "title": "Tarea", "command": "powershell" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(response.status, 400);
    }

    #[test]
    fn descriptor_validation_is_strict() {
        let descriptor = BridgeDescriptor {
            schema_version: 1,
            enabled: true,
            host: BRIDGE_HOST.to_string(),
            port: BRIDGE_PORT,
            base_url: format!("http://{BRIDGE_HOST}:{BRIDGE_PORT}/{API_VERSION}"),
            token: "a".repeat(64),
            api_version: API_VERSION.to_string(),
            generated_at: Utc::now().to_rfc3339(),
        };
        assert!(descriptor_is_valid(&descriptor));
        let mut disabled = descriptor.clone();
        disabled.enabled = false;
        assert!(descriptor_is_valid(&disabled));
        let mut exposed = descriptor;
        exposed.host = "0.0.0.0".to_string();
        assert!(!descriptor_is_valid(&exposed));
    }

    #[test]
    fn idempotency_cache_matches_operation_and_payload_fingerprint() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE jarvis_bridge_requests (
                request_key TEXT PRIMARY KEY,
                operation TEXT NOT NULL,
                fingerprint TEXT NOT NULL,
                response_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );",
        )
        .unwrap();
        let response = json!({ "id": "task-1", "title": "Una sola vez" });
        store_idempotent_response_on(
            &conn,
            "request-1234",
            "tasks.create",
            "fingerprint-a",
            &response,
        )
        .unwrap();
        let stored = load_idempotent_response_from(&conn, "request-1234").unwrap();
        assert_eq!(
            resolve_cached_response(stored.clone(), "tasks.create", "fingerprint-a").unwrap(),
            Some(response)
        );
        assert!(matches!(
            resolve_cached_response(stored, "tasks.create", "fingerprint-b"),
            Err(BackendError::Conflict(_))
        ));
    }

    #[test]
    fn focus_reports_live_remaining_time_and_enforces_range() {
        let planned = (Utc::now() + chrono::Duration::seconds(90)).to_rfc3339();
        let value = focus_value(commands::FocusSession {
            id: "focus-1".to_string(),
            task_id: None,
            task_title: None,
            duration_minutes: 5,
            remaining_seconds: 300,
            status: "active".to_string(),
            started_at: Utc::now().to_rfc3339(),
            planned_end_at: Some(planned),
            paused_at: None,
            paused_seconds: 0,
            ended_at: None,
            completed: false,
        });
        let remaining = value["remaining_seconds"].as_i64().unwrap();
        assert!((80..=90).contains(&remaining));

        let backend = MemoryBackend::default();
        let valid = handle_request(
            request("POST", "/v1/focus", json!({ "duration_minutes": 5 })),
            &backend,
            "test-token",
        );
        assert_eq!(valid.status, 201);
        let invalid = handle_request(
            request("POST", "/v1/focus", json!({ "duration_minutes": 4 })),
            &backend,
            "test-token",
        );
        assert_eq!(invalid.status, 400);
    }

    #[test]
    fn multiline_text_is_allowed_but_control_characters_are_rejected() {
        let backend = MemoryBackend::default();
        let valid = handle_request(
            request(
                "POST",
                "/v1/inbox",
                json!({ "text": "Idea principal\n\tDetalle" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(valid.status, 201);

        let invalid = handle_request(
            request(
                "POST",
                "/v1/inbox",
                json!({ "text": "No permitido\u{0007}" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(invalid.status, 400);
    }

    #[test]
    fn native_notifications_are_authenticated_bounded_and_strict() {
        let backend = MemoryBackend::default();
        let mut valid = request(
            "POST",
            "/v1/notifications",
            json!({ "title": "Jarvis", "body": "Tienes un recordatorio." }),
        );
        valid.headers.insert(
            "idempotency-key".to_string(),
            "notification-1234".to_string(),
        );
        let delivered = handle_request(valid, &backend, "test-token");
        assert_eq!(delivered.status, 201);
        assert_eq!(delivered.body["delivered"], true);

        let unknown = handle_request(
            request(
                "POST",
                "/v1/notifications",
                json!({ "title": "Jarvis", "body": "Aviso", "command": "powershell" }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(unknown.status, 400);

        let oversized = handle_request(
            request(
                "POST",
                "/v1/notifications",
                json!({ "title": "Jarvis", "body": "x".repeat(501) }),
            ),
            &backend,
            "test-token",
        );
        assert_eq!(oversized.status, 400);
    }
}
