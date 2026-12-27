use crate::database;
use chrono::{DateTime, Duration as ChronoDuration, NaiveDate, Utc};
use feed_rs::parser;
use rusqlite::{params, types::ValueRef, OpenFlags, OptionalExtension, Result as SqlResult};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::net::{IpAddr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSetting {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InboxItem {
    pub id: String,
    pub text: String,
    pub source: String,
    pub archived: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub id: String,
    pub category: String,
    pub title: String,
    pub message: Option<String>,
    pub source_type: Option<String>,
    pub source_id: Option<String>,
    pub severity: String,
    pub read: bool,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub status: String,
    pub target_date: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInput {
    pub name: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub target_date: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub start_at: String,
    pub end_at: Option<String>,
    pub source_type: String,
    pub source_id: Option<String>,
    pub completed: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventInput {
    pub title: String,
    pub description: Option<String>,
    pub start_at: String,
    pub end_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub description: Option<String>,
    pub due_date: Option<String>,
    pub reminder_at: Option<String>,
    pub project_id: Option<String>,
    pub priority: String,
    pub category: String,
    pub completed: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TaskInput {
    pub title: String,
    pub description: Option<String>,
    pub due_date: Option<String>,
    pub reminder_at: Option<String>,
    pub project_id: Option<String>,
    pub priority: String,
    pub category: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FocusSession {
    pub id: String,
    pub task_id: Option<String>,
    pub task_title: Option<String>,
    pub duration_minutes: i64,
    pub remaining_seconds: i64,
    pub status: String,
    pub started_at: String,
    pub planned_end_at: Option<String>,
    pub paused_at: Option<String>,
    pub paused_seconds: i64,
    pub ended_at: Option<String>,
    pub completed: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DashboardWidget {
    pub widget_id: String,
    pub position: i64,
    pub visible: bool,
    pub size: String,
    pub expanded: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NewsSource {
    pub id: String,
    pub name: String,
    pub url: String,
    pub category: String,
    pub enabled: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NewsArticle {
    pub id: String,
    pub title: String,
    pub source: String,
    pub category: String,
    pub summary: String,
    pub url: String,
    pub published_at: String,
    pub queried_at: String,
    pub read: bool,
    pub favorite: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MarketHistoryPoint {
    pub label: String,
    pub value: f64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MarketAsset {
    pub symbol: String,
    pub name: String,
    pub asset_type: String,
    pub enabled: bool,
    pub price: Option<f64>,
    pub change_percent: Option<f64>,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub volume: Option<f64>,
    pub currency: String,
    pub provider: String,
    pub status: String,
    pub data_quality: String,
    pub error: Option<String>,
    pub last_updated: Option<String>,
    pub history: Vec<MarketHistoryPoint>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MarketAssetInput {
    pub symbol: String,
    pub name: Option<String>,
    pub asset_type: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobSearch {
    pub id: String,
    pub title: String,
    pub location: Option<String>,
    pub mode: String,
    pub level: String,
    pub source: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobSearchInput {
    pub title: String,
    pub location: Option<String>,
    pub mode: String,
    pub level: String,
    pub source: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobListing {
    pub id: String,
    pub title: String,
    pub company: String,
    pub location: Option<String>,
    pub mode: Option<String>,
    pub level: Option<String>,
    pub source: Option<String>,
    pub url: Option<String>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub score: Option<i64>,
    pub matches: Option<String>,
    pub gaps: Option<String>,
    pub checklist: Option<String>,
    pub status: String,
    pub posted_at: Option<String>,
    pub saved_at: Option<String>,
    pub applied_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JobListingInput {
    pub id: Option<String>,
    pub title: String,
    pub company: String,
    pub location: Option<String>,
    pub mode: Option<String>,
    pub level: Option<String>,
    pub source: Option<String>,
    pub url: Option<String>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub score: Option<i64>,
    pub matches: Option<String>,
    pub gaps: Option<String>,
    pub checklist: Option<String>,
    pub status: Option<String>,
    pub posted_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AiConversation {
    pub id: String,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AiMessageRecord {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AiPlanInput {
    pub source_type: String,
    pub source_name: Option<String>,
    pub content: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PythonExercise {
    pub id: String,
    pub title: String,
    pub code: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PythonExecutionResult {
    pub id: String,
    pub exercise_id: Option<String>,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub duration_ms: i64,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PythonInterpreter {
    pub command: String,
    pub version: String,
    pub available: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PythonRunInput {
    pub exercise_id: Option<String>,
    pub code: String,
    pub timeout_seconds: Option<u64>,
    pub interpreter: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BackupRecord {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DataExportResult {
    pub path: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ServiceHealth {
    pub name: String,
    pub status: String,
    pub message: String,
    pub latency_ms: Option<i64>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub kind: String,
    pub route: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalDocument {
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub file_type: String,
    pub content: String,
    pub notes: Option<String>,
    pub page_count: Option<i64>,
    pub metadata: Option<String>,
    pub project_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LocalDocumentInput {
    pub title: String,
    pub file_name: String,
    pub file_type: String,
    pub content: String,
    pub notes: Option<String>,
    pub page_count: Option<i64>,
    pub metadata: Option<String>,
    pub project_id: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DocumentImportResult {
    pub file_name: String,
    pub file_type: String,
    pub content: String,
    pub page_count: Option<i64>,
    pub metadata: Option<String>,
    pub warning: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRule {
    pub id: String,
    pub name: String,
    pub trigger_type: String,
    pub condition_json: Option<String>,
    pub action_type: String,
    pub action_json: Option<String>,
    pub enabled: bool,
    pub last_run_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AutomationInput {
    pub name: String,
    pub trigger_type: String,
    pub condition_json: Option<String>,
    pub action_type: String,
    pub action_json: Option<String>,
    pub enabled: Option<bool>,
}

fn bool_to_int(value: bool) -> i64 {
    if value {
        1
    } else {
        0
    }
}

fn log_activity(
    conn: &rusqlite::Connection,
    category: &str,
    title: &str,
    message: Option<&str>,
    source_type: Option<&str>,
    source_id: Option<&str>,
    severity: &str,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO activity_events (id, category, title, message, source_type, source_id, severity, read, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8)",
        params![
            Uuid::new_v4().to_string(),
            category,
            title,
            message,
            source_type,
            source_id,
            severity,
            Utc::now().to_rfc3339()
        ],
    )
    .map_err(|error| error.to_string())?;
    conn.execute(
        "DELETE FROM activity_events
         WHERE id NOT IN (
             SELECT id FROM activity_events ORDER BY created_at DESC LIMIT 5000
         )",
        [],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn log_app(
    conn: &rusqlite::Connection,
    level: &str,
    target: &str,
    message: &str,
    details: Option<&str>,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO app_logs (id, level, target, message, details, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            Uuid::new_v4().to_string(),
            level,
            target,
            message,
            details,
            Utc::now().to_rfc3339()
        ],
    )
    .map_err(|error| error.to_string())?;
    conn.execute(
        "DELETE FROM app_logs WHERE id NOT IN (SELECT id FROM app_logs ORDER BY created_at DESC LIMIT 1000)",
        [],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn parse_rfc3339(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|date| date.with_timezone(&Utc))
}

fn valid_date_or_datetime(value: &str) -> bool {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok()
        || DateTime::parse_from_rfc3339(value).is_ok()
}

fn valid_single_line(value: &str, max: usize) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty() && trimmed.chars().count() <= max && !trimmed.chars().any(char::is_control)
}

fn valid_multiline(value: &str, max: usize) -> bool {
    value.chars().count() <= max
        && !value
            .chars()
            .any(|character| character.is_control() && character != '\n' && character != '\t')
}

fn valid_local_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:".contains(&byte))
}

fn validate_task_input(input: &TaskInput) -> Result<String, String> {
    if !valid_single_line(&input.title, 300) {
        return Err("La tarea necesita un título válido de hasta 300 caracteres.".to_string());
    }
    if input
        .description
        .as_deref()
        .is_some_and(|value| !valid_multiline(value, 4_000))
        || input
            .due_date
            .as_deref()
            .is_some_and(|value| value.len() > 80 || !valid_date_or_datetime(value))
        || input
            .reminder_at
            .as_deref()
            .is_some_and(|value| value.len() > 80 || parse_rfc3339(value).is_none())
        || input
            .project_id
            .as_deref()
            .is_some_and(|value| !valid_local_id(value))
        || !matches!(input.priority.as_str(), "baja" | "media" | "alta")
        || !matches!(
            input.category.as_str(),
            "universidad" | "personal" | "trabajo" | "finanzas" | "salud" | "otros"
        )
    {
        return Err("Los datos de la tarea no son válidos.".to_string());
    }
    Ok(input.title.trim().to_string())
}

fn app_data_dir() -> Result<PathBuf, String> {
    database::data_dir()
}

fn ensure_subdir(name: &str) -> Result<PathBuf, String> {
    let mut dir = app_data_dir()?;
    dir.push(name);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

fn file_record(path: PathBuf) -> Result<BackupRecord, String> {
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    Ok(BackupRecord {
        file_name: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("backup.db")
            .to_string(),
        path: path.to_string_lossy().to_string(),
        size_bytes: metadata.len(),
        created_at: metadata
            .created()
            .ok()
            .map(DateTime::<Utc>::from)
            .unwrap_or_else(Utc::now)
            .to_rfc3339(),
    })
}

fn create_sqlite_snapshot(destination: &PathBuf) -> Result<(), String> {
    if destination.exists() {
        return Err("El destino del backup ya existe; no se sobrescribió.".to_string());
    }
    let parent = destination
        .parent()
        .ok_or("No se pudo resolver la carpeta del backup.".to_string())?;
    let expected_parent = ensure_subdir("backups")?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let actual_parent = parent.canonicalize().map_err(|error| error.to_string())?;
    if actual_parent != expected_parent {
        return Err("El backup solo puede guardarse en la carpeta privada de Appa.".to_string());
    }

    let source = database::open_connection()?;
    source
        .execute("VACUUM INTO ?1", params![destination.to_string_lossy()])
        .map_err(|error| format!("No se pudo crear el snapshot SQLite: {error}"))?;

    let backup =
        rusqlite::Connection::open_with_flags(destination, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| error.to_string())?;
    let integrity: String = backup
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    if integrity != "ok" {
        return Err(format!(
            "SQLite reportó un backup inconsistente: {integrity}"
        ));
    }
    Ok(())
}

fn export_record(path: PathBuf) -> Result<DataExportResult, String> {
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    Ok(DataExportResult {
        file_name: path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("appa-export")
            .to_string(),
        path: path.to_string_lossy().to_string(),
        size_bytes: metadata.len(),
        created_at: Utc::now().to_rfc3339(),
    })
}

fn csv_cell(value: &str) -> String {
    format!(
        "\"{}\"",
        value.replace('"', "\"\"").replace(['\r', '\n'], " ")
    )
}

fn like_query(query: &str) -> String {
    format!("%{}%", query.trim().replace('%', "\\%").replace('_', "\\_"))
}

fn shorten(value: &str, max: usize) -> String {
    let trimmed = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if trimmed.chars().count() <= max {
        trimmed
    } else {
        format!("{}...", trimmed.chars().take(max).collect::<String>())
    }
}

fn html_to_text(value: &str) -> String {
    html2text::from_read(value.as_bytes(), 100)
        .unwrap_or_else(|_| value.to_string())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn stable_id(prefix: &str, value: &str) -> String {
    let sanitized = value
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .take(36)
        .collect::<String>()
        .to_lowercase();
    format!(
        "{prefix}-{sanitized}-{}",
        Uuid::new_v4()
            .to_string()
            .chars()
            .take(8)
            .collect::<String>()
    )
}

#[tauri::command]
pub fn get_app_settings() -> Result<Vec<AppSetting>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn
        .prepare("SELECT key, value FROM app_settings ORDER BY key")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(AppSetting {
                key: row.get(0)?,
                value: row.get(1)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_app_setting(key: String, value: String) -> Result<AppSetting, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now],
    )
    .map_err(|error| error.to_string())?;
    Ok(AppSetting { key, value })
}

#[tauri::command]
pub fn reset_local_data() -> Result<(), String> {
    // Un reset nunca comienza sin una copia consistente y verificada. El
    // snapshot queda disponible incluso si la transacción posterior falla.
    let backup = create_manual_backup()?;
    let mut conn = database::open_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute_batch(
        "
        DELETE FROM tasks;
        DELETE FROM inbox_items;
        DELETE FROM projects;
        DELETE FROM calendar_events;
        DELETE FROM activity_events;
        DELETE FROM reminders;
        DELETE FROM focus_sessions;
        DELETE FROM dashboard_layout;
        DELETE FROM news_articles;
        DELETE FROM market_prices;
        DELETE FROM market_history;
        DELETE FROM job_listings;
        DELETE FROM ai_messages;
        DELETE FROM ai_conversations;
        DELETE FROM ai_generated_plans;
        DELETE FROM python_execution_results;
        DELETE FROM python_exercises;
        DELETE FROM documents;
        ",
    )
    .map_err(|error| error.to_string())?;
    log_activity(
        &tx,
        "system",
        "Datos operativos restablecidos",
        Some(&format!("Backup previo: {}", backup.file_name)),
        Some("backup"),
        None,
        "warning",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    database::init_database()
}

fn query_table_json(
    conn: &rusqlite::Connection,
    table: &str,
    columns: &[&str],
) -> Result<Vec<serde_json::Value>, String> {
    let mut stmt = conn
        .prepare(&format!("SELECT {} FROM {}", columns.join(", "), table))
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let mut object = serde_json::Map::new();
            for (index, column) in columns.iter().enumerate() {
                let value = match row.get_ref(index)? {
                    ValueRef::Null => serde_json::Value::Null,
                    ValueRef::Integer(value) => serde_json::Value::from(value),
                    ValueRef::Real(value) => serde_json::Value::from(value),
                    ValueRef::Text(value) => {
                        serde_json::Value::from(String::from_utf8_lossy(value).to_string())
                    }
                    ValueRef::Blob(value) => {
                        serde_json::Value::from(format!("<blob:{} bytes>", value.len()))
                    }
                };
                object.insert((*column).to_string(), value);
            }
            Ok(serde_json::Value::Object(object))
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn create_manual_backup() -> Result<BackupRecord, String> {
    let source = database::db_path()?;
    if !source.exists() {
        database::init_database()?;
    }
    let mut destination = ensure_subdir("backups")?;
    let file_name = format!(
        "appa-backup-{}-{}.db",
        Utc::now().format("%Y%m%d-%H%M%S-%3f"),
        Uuid::new_v4()
            .simple()
            .to_string()
            .chars()
            .take(8)
            .collect::<String>()
    );
    destination.push(file_name);
    create_sqlite_snapshot(&destination)?;

    let conn = database::open_connection()?;
    let _ = log_activity(
        &conn,
        "system",
        "Backup creado",
        Some(&destination.to_string_lossy()),
        Some("backup"),
        None,
        "success",
    );
    file_record(destination)
}

#[tauri::command]
pub fn list_backups() -> Result<Vec<BackupRecord>, String> {
    let dir = ensure_subdir("backups")?;
    let mut backups = fs::read_dir(dir)
        .map_err(|error| error.to_string())?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("db"))
        .filter_map(|path| file_record(path).ok())
        .collect::<Vec<_>>();
    backups.sort_by(|left, right| right.created_at.cmp(&left.created_at));
    Ok(backups)
}

#[tauri::command]
pub fn export_all_data_json() -> Result<DataExportResult, String> {
    let conn = database::open_connection()?;
    let tables: [(&str, &[&str]); 20] = [
        ("app_settings", &["key", "value", "updated_at"]),
        (
            "tasks",
            &[
                "id",
                "title",
                "description",
                "due_date",
                "reminder_at",
                "project_id",
                "priority",
                "category",
                "completed",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "projects",
            &[
                "id",
                "name",
                "description",
                "status",
                "target_date",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "calendar_events",
            &[
                "id",
                "title",
                "description",
                "start_at",
                "end_at",
                "source_type",
                "source_id",
                "completed",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "activity_events",
            &[
                "id",
                "category",
                "title",
                "message",
                "source_type",
                "source_id",
                "severity",
                "read",
                "created_at",
            ],
        ),
        (
            "inbox_items",
            &[
                "id",
                "text",
                "source",
                "archived",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "reminders",
            &[
                "id",
                "task_id",
                "title",
                "remind_at",
                "completed",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "focus_sessions",
            &[
                "id",
                "task_id",
                "task_title",
                "duration_minutes",
                "remaining_seconds",
                "status",
                "started_at",
                "planned_end_at",
                "paused_at",
                "paused_seconds",
                "ended_at",
                "completed",
            ],
        ),
        (
            "dashboard_layout",
            &[
                "widget_id",
                "position",
                "visible",
                "size",
                "expanded",
                "updated_at",
            ],
        ),
        (
            "news_sources",
            &[
                "id",
                "name",
                "url",
                "category",
                "enabled",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "news_articles",
            &[
                "id",
                "title",
                "source",
                "category",
                "summary",
                "url",
                "published_at",
                "queried_at",
                "read",
                "favorite",
            ],
        ),
        (
            "market_assets",
            &[
                "symbol",
                "name",
                "asset_type",
                "enabled",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "market_prices",
            &[
                "symbol",
                "name",
                "asset_type",
                "price",
                "change_percent",
                "open",
                "high",
                "low",
                "volume",
                "currency",
                "provider",
                "status",
                "data_quality",
                "error",
                "last_updated",
            ],
        ),
        (
            "market_history",
            &["id", "symbol", "label", "value", "recorded_at"],
        ),
        (
            "job_searches",
            &[
                "id",
                "title",
                "location",
                "mode",
                "level",
                "source",
                "notes",
                "created_at",
                "updated_at",
            ],
        ),
        (
            "job_listings",
            &[
                "id",
                "title",
                "company",
                "location",
                "mode",
                "level",
                "source",
                "url",
                "description",
                "notes",
                "score",
                "matches",
                "gaps",
                "checklist",
                "status",
                "posted_at",
                "saved_at",
                "applied_at",
                "updated_at",
            ],
        ),
        (
            "ai_conversations",
            &["id", "title", "created_at", "updated_at"],
        ),
        (
            "ai_messages",
            &["id", "conversation_id", "role", "content", "created_at"],
        ),
        (
            "python_exercises",
            &["id", "title", "code", "created_at", "updated_at"],
        ),
        (
            "documents",
            &[
                "id",
                "title",
                "file_name",
                "file_type",
                "content",
                "notes",
                "page_count",
                "metadata",
                "project_id",
                "created_at",
                "updated_at",
            ],
        ),
    ];

    let mut data = serde_json::Map::new();
    for (table, columns) in tables {
        data.insert(
            table.to_string(),
            serde_json::Value::from(query_table_json(&conn, table, columns)?),
        );
    }
    let payload = serde_json::json!({
        "schema": "appa-local-export-v1",
        "exportedAt": Utc::now().to_rfc3339(),
        "data": data
    });

    let mut destination = ensure_subdir("exports")?;
    destination.push(format!(
        "appa-export-{}.json",
        Utc::now().format("%Y%m%d-%H%M%S")
    ));
    fs::write(
        &destination,
        serde_json::to_string_pretty(&payload).map_err(|error| error.to_string())?,
    )
    .map_err(|error| error.to_string())?;
    log_activity(
        &conn,
        "system",
        "Export JSON creado",
        Some(&destination.to_string_lossy()),
        Some("export"),
        None,
        "success",
    )?;
    export_record(destination)
}

#[tauri::command]
pub fn export_tasks_csv() -> Result<DataExportResult, String> {
    let tasks = get_tasks()?;
    let mut csv = String::from("id,title,description,due_date,reminder_at,project_id,priority,category,completed,created_at,updated_at\n");
    for task in tasks {
        csv.push_str(&format!(
            "{},{},{},{},{},{},{},{},{},{},{}\n",
            csv_cell(&task.id),
            csv_cell(&task.title),
            csv_cell(task.description.as_deref().unwrap_or("")),
            csv_cell(task.due_date.as_deref().unwrap_or("")),
            csv_cell(task.reminder_at.as_deref().unwrap_or("")),
            csv_cell(task.project_id.as_deref().unwrap_or("")),
            csv_cell(&task.priority),
            csv_cell(&task.category),
            bool_to_int(task.completed),
            csv_cell(&task.created_at),
            csv_cell(&task.updated_at)
        ));
    }
    let mut destination = ensure_subdir("exports")?;
    destination.push(format!(
        "appa-tareas-{}.csv",
        Utc::now().format("%Y%m%d-%H%M%S")
    ));
    fs::write(&destination, csv).map_err(|error| error.to_string())?;
    export_record(destination)
}

#[tauri::command]
pub fn export_jobs_csv() -> Result<DataExportResult, String> {
    let jobs = get_job_listings()?;
    let mut csv = String::from("id,title,company,location,mode,level,source,url,status,posted_at,saved_at,applied_at,updated_at,notes\n");
    for job in jobs {
        csv.push_str(&format!(
            "{},{},{},{},{},{},{},{},{},{},{},{},{},{}\n",
            csv_cell(&job.id),
            csv_cell(&job.title),
            csv_cell(&job.company),
            csv_cell(job.location.as_deref().unwrap_or("")),
            csv_cell(job.mode.as_deref().unwrap_or("")),
            csv_cell(job.level.as_deref().unwrap_or("")),
            csv_cell(job.source.as_deref().unwrap_or("")),
            csv_cell(job.url.as_deref().unwrap_or("")),
            csv_cell(&job.status),
            csv_cell(job.posted_at.as_deref().unwrap_or("")),
            csv_cell(job.saved_at.as_deref().unwrap_or("")),
            csv_cell(job.applied_at.as_deref().unwrap_or("")),
            csv_cell(&job.updated_at),
            csv_cell(job.notes.as_deref().unwrap_or(""))
        ));
    }
    let mut destination = ensure_subdir("exports")?;
    destination.push(format!(
        "appa-empleos-{}.csv",
        Utc::now().format("%Y%m%d-%H%M%S")
    ));
    fs::write(&destination, csv).map_err(|error| error.to_string())?;
    export_record(destination)
}

#[tauri::command]
pub fn get_service_health() -> Result<Vec<ServiceHealth>, String> {
    let now = Utc::now().to_rfc3339();
    let started = Instant::now();
    let sqlite_status = match database::open_connection() {
        Ok(conn) => conn
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get::<_, i64>(0))
            .map(|count| ServiceHealth {
                name: "SQLite local".to_string(),
                status: "ok".to_string(),
                message: format!("Base operativa con {count} tareas registradas."),
                latency_ms: Some(started.elapsed().as_millis() as i64),
                updated_at: now.clone(),
            })
            .unwrap_or_else(|error| ServiceHealth {
                name: "SQLite local".to_string(),
                status: "error".to_string(),
                message: error.to_string(),
                latency_ms: Some(started.elapsed().as_millis() as i64),
                updated_at: now.clone(),
            }),
        Err(error) => ServiceHealth {
            name: "SQLite local".to_string(),
            status: "error".to_string(),
            message: error,
            latency_ms: Some(started.elapsed().as_millis() as i64),
            updated_at: now.clone(),
        },
    };

    let db_path = database::db_path()?;
    let backup_count = list_backups().unwrap_or_default().len();
    let python = Command::new("python")
        .arg("--version")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .or_else(|_| {
            Command::new("py")
                .arg("-3")
                .arg("--version")
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
        });
    let python_status = match python {
        Ok(output) if output.status.success() => {
            let text = String::from_utf8_lossy(if output.stdout.is_empty() {
                &output.stderr
            } else {
                &output.stdout
            })
            .trim()
            .to_string();
            ServiceHealth {
                name: "Python Runner".to_string(),
                status: "ok".to_string(),
                message: text,
                latency_ms: None,
                updated_at: now.clone(),
            }
        }
        Ok(output) => ServiceHealth {
            name: "Python Runner".to_string(),
            status: "warning".to_string(),
            message: String::from_utf8_lossy(&output.stderr).trim().to_string(),
            latency_ms: None,
            updated_at: now.clone(),
        },
        Err(_) => ServiceHealth {
            name: "Python Runner".to_string(),
            status: "warning".to_string(),
            message: "No se detecto python o py en PATH.".to_string(),
            latency_ms: None,
            updated_at: now.clone(),
        },
    };

    Ok(vec![
        sqlite_status,
        ServiceHealth {
            name: "Archivo de base".to_string(),
            status: if db_path.exists() { "ok" } else { "error" }.to_string(),
            message: db_path.to_string_lossy().to_string(),
            latency_ms: None,
            updated_at: now.clone(),
        },
        ServiceHealth {
            name: "Backups".to_string(),
            status: if backup_count > 0 { "ok" } else { "warning" }.to_string(),
            message: format!("{backup_count} backups locales disponibles."),
            latency_ms: None,
            updated_at: now.clone(),
        },
        python_status,
        ServiceHealth {
            name: "Modo local primero".to_string(),
            status: "ok".to_string(),
            message: "Noticias, mercado y empleos consultan internet solo desde sus modulos y respetan privacidad.".to_string(),
            latency_ms: None,
            updated_at: now,
        },
    ])
}

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = validated_http_url(&url, true)?;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

fn validated_http_url(value: &str, allow_private: bool) -> Result<reqwest::Url, String> {
    if value.len() > 2_048 || value.chars().any(|character| character.is_control()) {
        return Err("La URL no es válida.".to_string());
    }
    let url = reqwest::Url::parse(value).map_err(|_| "La URL no es válida.".to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Solo se permiten URLs HTTP o HTTPS sin credenciales.".to_string());
    }
    if !allow_private {
        ensure_public_destination(&url)?;
    }
    Ok(url)
}

fn ensure_public_destination(url: &reqwest::Url) -> Result<(), String> {
    let port = url
        .port_or_known_default()
        .ok_or("La URL no tiene un puerto válido.".to_string())?;
    let host = url
        .host_str()
        .ok_or("La URL no contiene un host.".to_string())?;
    if let Ok(address) = host.parse::<IpAddr>() {
        return ensure_public_ip(address);
    }
    let normalized = host.trim_end_matches('.').to_ascii_lowercase();
    if normalized == "localhost"
        || normalized.ends_with(".localhost")
        || normalized.ends_with(".local")
        || normalized.ends_with(".internal")
    {
        return Err("La fuente apunta a una red local no permitida.".to_string());
    }
    let addresses = (normalized.as_str(), port)
        .to_socket_addrs()
        .map_err(|_| "No se pudo resolver el host de la fuente.".to_string())?
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err("El host de la fuente no devolvió direcciones.".to_string());
    }
    for address in addresses {
        ensure_public_ip(address.ip())?;
    }
    Ok(())
}

fn ensure_public_ip(address: IpAddr) -> Result<(), String> {
    let blocked = match address {
        IpAddr::V4(ip) => {
            let octets = ip.octets();
            ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.is_broadcast()
                || ip.is_unspecified()
                || octets[0] == 0
                || (octets[0] == 100 && (64..=127).contains(&octets[1]))
                || (octets[0] == 192 && octets[1] == 0 && octets[2] == 0)
                || (octets[0] == 198 && (octets[1] == 18 || octets[1] == 19))
                || (octets[0] == 192 && octets[1] == 0 && octets[2] == 2)
                || (octets[0] == 198 && octets[1] == 51 && octets[2] == 100)
                || (octets[0] == 203 && octets[1] == 0 && octets[2] == 113)
                || octets[0] >= 240
        }
        IpAddr::V6(ip) => {
            let segments = ip.segments();
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || (segments[0] & 0xfe00) == 0xfc00
                || (segments[0] & 0xffc0) == 0xfe80
                || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        }
    };
    if blocked {
        Err("La fuente apunta a una dirección local o reservada.".to_string())
    } else {
        Ok(())
    }
}

fn read_response_limited(
    response: reqwest::blocking::Response,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    if response
        .content_length()
        .is_some_and(|length| length > max_bytes)
    {
        return Err(format!(
            "La respuesta externa supera el límite de {} MiB.",
            max_bytes / (1024 * 1024)
        ));
    }
    let mut bytes = Vec::new();
    response
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > max_bytes {
        return Err(format!(
            "La respuesta externa supera el límite de {} MiB.",
            max_bytes / (1024 * 1024)
        ));
    }
    Ok(bytes)
}

#[tauri::command]
pub fn notify_appa(title: String, body: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    log_activity(
        &conn,
        "notifications",
        &title,
        Some(&body),
        Some("notification"),
        None,
        "info",
    )?;
    Ok(())
}

#[tauri::command]
pub fn send_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title.clone())
        .body(body.clone())
        .show()
        .map_err(|error| error.to_string())?;
    let conn = database::open_connection()?;
    log_activity(
        &conn,
        "notifications",
        &title,
        Some(&body),
        Some("notification"),
        None,
        "success",
    )?;
    Ok(())
}

#[tauri::command]
pub fn check_due_reminders(app: AppHandle) -> Result<Vec<Task>, String> {
    let mut conn = database::open_connection()?;
    let due = claim_due_reminders(&mut conn, Utc::now())?;
    for task in &due {
        let _ = app
            .notification()
            .builder()
            .title("Recordatorio de Appa")
            .body(task.title.clone())
            .show();
        log_activity(
            &conn,
            "notifications",
            "Recordatorio de Appa",
            Some(&task.title),
            Some("reminder"),
            Some(&task.id),
            "info",
        )?;
    }
    Ok(due)
}

fn claim_due_reminders(
    conn: &mut rusqlite::Connection,
    now: DateTime<Utc>,
) -> Result<Vec<Task>, String> {
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let due = {
        let mut stmt = tx
            .prepare(
                "SELECT t.id, t.title, t.description, t.due_date, t.reminder_at,
                    t.project_id, t.priority, t.category, t.completed,
                    t.created_at, t.updated_at
             FROM tasks t
             WHERE t.completed = 0
               AND EXISTS (
                   SELECT 1 FROM reminders r
                   WHERE r.task_id = t.id AND r.completed = 0
                     AND julianday(r.remind_at) <= julianday(?1)
               )
             ORDER BY t.reminder_at ASC",
            )
            .map_err(|error| error.to_string())?;
        let rows = stmt
            .query_map(params![now.to_rfc3339()], |row| {
                Ok(Task {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    description: row.get(2)?,
                    due_date: row.get(3)?,
                    reminder_at: row.get(4)?,
                    project_id: row.get(5)?,
                    priority: row.get(6)?,
                    category: row.get(7)?,
                    completed: row.get::<_, i64>(8)? == 1,
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            })
            .map_err(|error| error.to_string())?;
        rows.collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?
    };
    for task in &due {
        tx.execute(
            "UPDATE reminders SET completed = 1, updated_at = ?1
             WHERE task_id = ?2 AND completed = 0",
            params![now.to_rfc3339(), task.id],
        )
        .map_err(|error| error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    Ok(due)
}

#[tauri::command]
pub fn snooze_task_reminder(id: String, minutes: i64) -> Result<Task, String> {
    let mut conn = database::open_connection()?;
    let next = (Utc::now() + ChronoDuration::minutes(minutes.clamp(5, 1440))).to_rfc3339();
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let changed = tx
        .execute(
            "UPDATE tasks SET reminder_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![next, now, id],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("No se encontró la tarea.".to_string());
    }
    tx.execute(
        "UPDATE reminders SET completed = 1, updated_at = ?1 WHERE task_id = ?2",
        params![now, id],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO reminders (id, task_id, title, remind_at, completed, created_at, updated_at)
         SELECT 'task-' || id, id, title, ?1, 0, ?2, ?2 FROM tasks WHERE id = ?3
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, remind_at = excluded.remind_at,
             completed = 0, updated_at = excluded.updated_at",
        params![next, now, id],
    )
    .map_err(|error| error.to_string())?;
    tx.commit().map_err(|error| error.to_string())?;
    get_tasks()?
        .into_iter()
        .find(|task| task.id == id)
        .ok_or("No se encontro la tarea.".to_string())
}

#[tauri::command]
pub fn refresh_news_backend() -> Result<Vec<NewsArticle>, String> {
    const MAX_RSS_BYTES: u64 = 4 * 1024 * 1024;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .user_agent("Appa/2.0 local desktop assistant")
        .build()
        .map_err(|error| error.to_string())?;
    let sources = get_news_sources()?
        .into_iter()
        .filter(|source| source.enabled)
        .collect::<Vec<_>>();
    let conn = database::open_connection()?;
    let mut articles = Vec::new();
    for source in sources {
        let source_url = match validated_http_url(&source.url, false) {
            Ok(value) => value,
            Err(error) => {
                let _ = log_app(
                    &conn,
                    "warning",
                    "news",
                    "Fuente RSS bloqueada por seguridad",
                    Some(&format!("{}: {error}", source.name)),
                );
                continue;
            }
        };
        let response = match client.get(source_url).send() {
            Ok(value) => value,
            Err(error) => {
                let _ = log_app(
                    &conn,
                    "warning",
                    "news",
                    "Fuente RSS no disponible",
                    Some(&format!("{}: {error}", source.name)),
                );
                continue;
            }
        };
        if !response.status().is_success() {
            let _ = log_app(
                &conn,
                "warning",
                "news",
                "Fuente RSS respondio con error",
                Some(&format!("{}: {}", source.name, response.status())),
            );
            continue;
        }
        let bytes = match read_response_limited(response, MAX_RSS_BYTES) {
            Ok(value) => value,
            Err(error) => {
                let _ = log_app(
                    &conn,
                    "warning",
                    "news",
                    "Fuente RSS excede el límite seguro",
                    Some(&format!("{}: {error}", source.name)),
                );
                continue;
            }
        };
        let feed = match parser::parse(bytes.as_slice()) {
            Ok(value) => value,
            Err(error) => {
                let _ = log_app(
                    &conn,
                    "warning",
                    "news",
                    "No se pudo parsear RSS/Atom",
                    Some(&format!("{}: {error}", source.name)),
                );
                continue;
            }
        };
        for entry in feed.entries.into_iter().take(12) {
            let url = entry
                .links
                .first()
                .map(|link| link.href.clone())
                .unwrap_or_default();
            if url.is_empty() {
                continue;
            }
            let title = entry
                .title
                .as_ref()
                .map(|text| text.content.clone())
                .unwrap_or_else(|| "Sin titulo".to_string());
            let summary = entry
                .summary
                .as_ref()
                .map(|text| html_to_text(&text.content))
                .or_else(|| {
                    entry
                        .content
                        .as_ref()
                        .and_then(|content| content.body.as_ref())
                        .map(|body| html_to_text(body))
                })
                .unwrap_or_default();
            let published = entry
                .published
                .or(entry.updated)
                .unwrap_or_else(Utc::now)
                .to_rfc3339();
            articles.push(NewsArticle {
                id: stable_id(&source.id, &url),
                title,
                source: source.name.clone(),
                category: source.category.clone(),
                summary: shorten(&summary, 420),
                url,
                published_at: published,
                queried_at: Utc::now().to_rfc3339(),
                read: false,
                favorite: false,
            });
        }
    }
    save_news_articles(articles)
}

#[derive(Deserialize)]
struct YahooChartEnvelope {
    chart: YahooChart,
}

#[derive(Deserialize)]
struct YahooChart {
    result: Option<Vec<YahooChartResult>>,
}

#[derive(Deserialize)]
struct YahooChartResult {
    meta: YahooChartMeta,
    #[serde(default)]
    timestamp: Vec<i64>,
    indicators: YahooIndicators,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct YahooChartMeta {
    currency: Option<String>,
    regular_market_price: Option<f64>,
    regular_market_change_percent: Option<f64>,
    regular_market_day_high: Option<f64>,
    regular_market_day_low: Option<f64>,
    regular_market_volume: Option<f64>,
    regular_market_time: Option<i64>,
    chart_previous_close: Option<f64>,
    long_name: Option<String>,
    short_name: Option<String>,
}

#[derive(Deserialize)]
struct YahooIndicators {
    #[serde(default)]
    quote: Vec<YahooQuote>,
}

#[derive(Deserialize, Default)]
struct YahooQuote {
    #[serde(default)]
    open: Vec<Option<f64>>,
    #[serde(default)]
    high: Vec<Option<f64>>,
    #[serde(default)]
    low: Vec<Option<f64>>,
    #[serde(default)]
    close: Vec<Option<f64>>,
    #[serde(default)]
    volume: Vec<Option<f64>>,
}

fn normalized_market_symbol(value: &str) -> Result<String, String> {
    let symbol = value.trim().to_uppercase();
    if symbol.is_empty()
        || symbol.len() > 20
        || !symbol
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'^' | b'='))
    {
        return Err(
            "Usa un símbolo válido, por ejemplo AAPL, BRK-B, BTC-USD o EURUSD=X.".to_string(),
        );
    }
    Ok(symbol)
}

fn yahoo_url_symbol(symbol: &str) -> String {
    symbol.replace('^', "%5E").replace('=', "%3D")
}

fn parse_yahoo_chart(payload: &str, mut asset: MarketAsset) -> Result<MarketAsset, String> {
    let envelope = serde_json::from_str::<YahooChartEnvelope>(payload)
        .map_err(|_| "Yahoo Finance devolvió una respuesta inválida.".to_string())?;
    let result = envelope
        .chart
        .result
        .and_then(|items| items.into_iter().next())
        .ok_or_else(|| "Yahoo Finance no devolvió datos para este símbolo.".to_string())?;
    let quote = result
        .indicators
        .quote
        .into_iter()
        .next()
        .unwrap_or_default();
    let last_close = quote.close.iter().rev().flatten().copied().next();
    let price = result.meta.regular_market_price.or(last_close);
    if !price.is_some_and(|value| value.is_finite() && value > 0.0) {
        return Err("Yahoo Finance no devolvió un precio utilizable.".to_string());
    }

    let last_index = quote.close.iter().rposition(Option::is_some);
    let at = |values: &[Option<f64>]| {
        last_index
            .and_then(|index| values.get(index))
            .copied()
            .flatten()
            .filter(|value| value.is_finite())
    };
    let history = result
        .timestamp
        .iter()
        .zip(quote.close.iter())
        .filter_map(|(timestamp, value)| {
            let value = value.filter(|number| number.is_finite())?;
            let label = DateTime::<Utc>::from_timestamp(*timestamp, 0)?
                .format("%Y-%m-%d")
                .to_string();
            Some(MarketHistoryPoint { label, value })
        })
        .collect::<Vec<_>>();
    let previous = result.meta.chart_previous_close;
    asset.price = price;
    asset.change_percent = result.meta.regular_market_change_percent.or_else(|| {
        previous.and_then(|previous| {
            price
                .filter(|_| previous > 0.0)
                .map(|current| ((current - previous) / previous) * 100.0)
        })
    });
    asset.open = at(&quote.open);
    asset.high = result
        .meta
        .regular_market_day_high
        .or_else(|| at(&quote.high));
    asset.low = result
        .meta
        .regular_market_day_low
        .or_else(|| at(&quote.low));
    asset.volume = result
        .meta
        .regular_market_volume
        .or_else(|| at(&quote.volume));
    asset.currency = result.meta.currency.unwrap_or_else(|| "USD".to_string());
    if asset.name == asset.symbol {
        asset.name = result
            .meta
            .long_name
            .or(result.meta.short_name)
            .unwrap_or_else(|| asset.symbol.clone());
    }
    asset.provider = "Yahoo Finance".to_string();
    asset.status = "updated".to_string();
    asset.data_quality = "delayed_or_realtime".to_string();
    asset.error = None;
    asset.last_updated = result
        .meta
        .regular_market_time
        .and_then(|value| DateTime::<Utc>::from_timestamp(value, 0))
        .map(|value| value.to_rfc3339())
        .or_else(|| Some(Utc::now().to_rfc3339()));
    asset.history = history;
    Ok(asset)
}

fn fetch_yahoo_market(
    client: &reqwest::blocking::Client,
    asset: MarketAsset,
) -> Result<MarketAsset, String> {
    let symbol = yahoo_url_symbol(&normalized_market_symbol(&asset.symbol)?);
    let mut last_error = "Yahoo Finance no respondió.".to_string();
    for host in ["query1.finance.yahoo.com", "query2.finance.yahoo.com"] {
        let url = format!(
            "https://{host}/v8/finance/chart/{symbol}?range=1mo&interval=1d&events=history"
        );
        let response = match client.get(url).send() {
            Ok(response) if response.status().is_success() => response,
            Ok(response) => {
                last_error = format!("Yahoo Finance respondió con estado {}.", response.status());
                continue;
            }
            Err(error) => {
                last_error = format!("No se pudo consultar Yahoo Finance: {error}");
                continue;
            }
        };
        let bytes = read_response_limited(response, 512 * 1024)?;
        match parse_yahoo_chart(&String::from_utf8_lossy(&bytes), asset.clone()) {
            Ok(updated) => return Ok(updated),
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

#[tauri::command]
pub fn refresh_market_prices_backend() -> Result<Vec<MarketAsset>, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(8))
        .no_proxy()
        .user_agent("Mozilla/5.0 Appa/0.5 local desktop assistant")
        .build()
        .map_err(|error| error.to_string())?;
    let assets = get_market_assets()?;
    let handles = assets
        .into_iter()
        .map(|asset| {
            let client = client.clone();
            std::thread::spawn(move || {
                if !asset.enabled {
                    return asset;
                }
                fetch_yahoo_market(&client, asset.clone()).unwrap_or_else(|error| {
                    let mut cached = asset;
                    cached.status = if cached.price.is_some() {
                        "cache"
                    } else {
                        "error"
                    }
                    .to_string();
                    cached.error = Some(if cached.price.is_some() {
                        format!("No se pudo actualizar; se conserva el último precio. {error}")
                    } else {
                        error
                    });
                    cached
                })
            })
        })
        .collect::<Vec<_>>();
    let updated = handles
        .into_iter()
        .map(|handle| {
            handle
                .join()
                .map_err(|_| "Falló un trabajador de actualización de mercado".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    save_market_prices(updated)
}

#[tauri::command]
pub fn universal_search(query: String) -> Result<Vec<SearchResult>, String> {
    let term = query.trim();
    if term.len() < 2 {
        return Ok(Vec::new());
    }
    let like = like_query(term);
    let conn = database::open_connection()?;
    let mut results = Vec::new();

    let mut task_stmt = conn
        .prepare("SELECT id, title, COALESCE(description, ''), updated_at FROM tasks WHERE title LIKE ?1 OR COALESCE(description, '') LIKE ?1 ORDER BY updated_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        task_stmt
            .query_map(params![like], |row| {
                let title: String = row.get(1)?;
                let body: String = row.get(2)?;
                Ok(SearchResult {
                    id: row.get(0)?,
                    title,
                    snippet: shorten(&body, 180),
                    kind: "Tarea".to_string(),
                    route: "tasks".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    let mut project_stmt = conn
        .prepare("SELECT id, name, COALESCE(description, ''), updated_at FROM projects WHERE name LIKE ?1 OR COALESCE(description, '') LIKE ?1 ORDER BY updated_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        project_stmt
            .query_map(params![like], |row| {
                Ok(SearchResult {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: shorten(&row.get::<_, String>(2)?, 180),
                    kind: "Proyecto".to_string(),
                    route: "projects".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    let mut calendar_stmt = conn
        .prepare("SELECT id, title, COALESCE(description, ''), start_at FROM calendar_events WHERE title LIKE ?1 OR COALESCE(description, '') LIKE ?1 ORDER BY start_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        calendar_stmt
            .query_map(params![like], |row| {
                Ok(SearchResult {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: shorten(&row.get::<_, String>(2)?, 180),
                    kind: "Agenda".to_string(),
                    route: "calendar".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    let mut job_stmt = conn
        .prepare("SELECT id, title, company || ' ' || COALESCE(description, '') || ' ' || COALESCE(notes, ''), updated_at FROM job_listings WHERE title LIKE ?1 OR company LIKE ?1 OR COALESCE(description, '') LIKE ?1 OR COALESCE(notes, '') LIKE ?1 ORDER BY updated_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        job_stmt
            .query_map(params![like], |row| {
                Ok(SearchResult {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: shorten(&row.get::<_, String>(2)?, 180),
                    kind: "Empleo".to_string(),
                    route: "jobs".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    let mut ai_stmt = conn
        .prepare("SELECT id, role, content, created_at FROM ai_messages WHERE content LIKE ?1 ORDER BY created_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        ai_stmt
            .query_map(params![like], |row| {
                let role: String = row.get(1)?;
                Ok(SearchResult {
                    id: row.get(0)?,
                    title: format!("Mensaje AI ({role})"),
                    snippet: shorten(&row.get::<_, String>(2)?, 180),
                    kind: "AI".to_string(),
                    route: "ai".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    let mut doc_stmt = conn
        .prepare("SELECT id, title, content, updated_at FROM documents WHERE title LIKE ?1 OR content LIKE ?1 OR COALESCE(notes, '') LIKE ?1 ORDER BY updated_at DESC LIMIT 20")
        .map_err(|error| error.to_string())?;
    results.extend(
        doc_stmt
            .query_map(params![like], |row| {
                Ok(SearchResult {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: shorten(&row.get::<_, String>(2)?, 180),
                    kind: "Documento".to_string(),
                    route: "documents".to_string(),
                    updated_at: row.get(3)?,
                })
            })
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?,
    );

    results.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    results.truncate(60);
    Ok(results)
}

#[tauri::command]
pub fn get_documents() -> Result<Vec<LocalDocument>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn
        .prepare("SELECT id, title, file_name, file_type, content, notes, page_count, metadata, project_id, created_at, updated_at FROM documents ORDER BY updated_at DESC")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(LocalDocument {
                id: row.get(0)?,
                title: row.get(1)?,
                file_name: row.get(2)?,
                file_type: row.get(3)?,
                content: row.get(4)?,
                notes: row.get(5)?,
                page_count: row.get(6)?,
                metadata: row.get(7)?,
                project_id: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_document(
    id: Option<String>,
    input: LocalDocumentInput,
) -> Result<LocalDocument, String> {
    let title = input.title.trim();
    let content = input.content.trim();
    if title.is_empty() {
        return Err("El documento necesita un titulo.".to_string());
    }
    if content.is_empty() {
        return Err("El documento no tiene texto indexable.".to_string());
    }
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let document_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    conn.execute(
        "INSERT INTO documents (id, title, file_name, file_type, content, notes, page_count, metadata, project_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, file_name = excluded.file_name,
            file_type = excluded.file_type, content = excluded.content, notes = excluded.notes, page_count = excluded.page_count,
            metadata = excluded.metadata, project_id = excluded.project_id, updated_at = excluded.updated_at",
        params![document_id, title, input.file_name, input.file_type, content, input.notes, input.page_count, input.metadata, input.project_id, now],
    )
    .map_err(|error| error.to_string())?;
    log_activity(
        &conn,
        "documents",
        "Documento guardado",
        Some(title),
        Some("document"),
        Some(&document_id),
        "success",
    )?;
    get_documents()?
        .into_iter()
        .find(|document| document.id == document_id)
        .ok_or("No se encontro el documento.".to_string())
}

#[tauri::command]
pub fn delete_document(id: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM documents WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_automations() -> Result<Vec<AutomationRule>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn
        .prepare("SELECT id, name, trigger_type, condition_json, action_type, action_json, enabled, last_run_at, created_at, updated_at FROM automations ORDER BY updated_at DESC")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(AutomationRule {
                id: row.get(0)?,
                name: row.get(1)?,
                trigger_type: row.get(2)?,
                condition_json: row.get(3)?,
                action_type: row.get(4)?,
                action_json: row.get(5)?,
                enabled: row.get::<_, i64>(6)? == 1,
                last_run_at: row.get(7)?,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_automation(
    id: Option<String>,
    input: AutomationInput,
) -> Result<AutomationRule, String> {
    if input.name.trim().is_empty() {
        return Err("La regla necesita un nombre.".to_string());
    }
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let rule_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    conn.execute(
        "INSERT INTO automations (id, name, trigger_type, condition_json, action_type, action_json, enabled, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, trigger_type = excluded.trigger_type, condition_json = excluded.condition_json,
            action_type = excluded.action_type, action_json = excluded.action_json, enabled = excluded.enabled, updated_at = excluded.updated_at",
        params![rule_id, input.name, input.trigger_type, input.condition_json, input.action_type, input.action_json, bool_to_int(input.enabled.unwrap_or(true)), now],
    )
    .map_err(|error| error.to_string())?;
    get_automations()?
        .into_iter()
        .find(|rule| rule.id == rule_id)
        .ok_or("No se encontro la regla.".to_string())
}

#[tauri::command]
pub fn delete_automation(id: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM automations WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn import_document_from_path(path: String) -> Result<DocumentImportResult, String> {
    const MAX_SOURCE_BYTES: u64 = 25 * 1024 * 1024;
    const MAX_EXTRACTED_BYTES: usize = 5 * 1024 * 1024;
    let path_buf = PathBuf::from(&path)
        .canonicalize()
        .map_err(|_| "El archivo no existe o no es accesible.".to_string())?;
    let file_metadata = fs::metadata(&path_buf).map_err(|error| error.to_string())?;
    if !file_metadata.is_file() {
        return Err("La ruta seleccionada no es un archivo regular.".to_string());
    }
    if file_metadata.len() > MAX_SOURCE_BYTES {
        return Err("El archivo supera el límite seguro de 25 MiB.".to_string());
    }
    let file_name = path_buf
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("documento")
        .to_string();
    let extension = path_buf
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_lowercase();
    if extension == "pdf" {
        let content = pdf_extract::extract_text(&path_buf)
            .map_err(|error| format!("No se pudo extraer texto del PDF: {error}"))?;
        let trimmed = content.trim().to_string();
        if trimmed.len() > MAX_EXTRACTED_BYTES {
            return Err("El texto extraído supera el límite seguro de 5 MiB.".to_string());
        }
        return Ok(DocumentImportResult {
            file_name,
            file_type: "application/pdf".to_string(),
            content: trimmed.clone(),
            page_count: None,
            metadata: Some(
                serde_json::json!({ "sourcePath": path_buf.to_string_lossy() }).to_string(),
            ),
            warning: if trimmed.is_empty() {
                Some(
                    "El PDF no contiene texto extraible. Puede ser escaneado y requerir OCR."
                        .to_string(),
                )
            } else {
                None
            },
        });
    }
    if ["png", "jpg", "jpeg", "webp", "gif", "bmp"].contains(&extension.as_str()) {
        return Ok(DocumentImportResult {
            file_name,
            file_type: format!("image/{extension}"),
            content: String::new(),
            page_count: None,
            metadata: Some(
                serde_json::json!({ "sourcePath": path_buf.to_string_lossy() }).to_string(),
            ),
            warning: Some("Imagen importada sin OCR. Instala/configura OCR local para extraer texto; Appa no fingira entenderla.".to_string()),
        });
    }
    let allowed_text = [
        "txt", "md", "csv", "json", "xml", "yaml", "yml", "toml", "rs", "py", "js", "ts", "tsx",
        "jsx", "html", "css", "sql", "log",
    ];
    if !extension.is_empty() && !allowed_text.contains(&extension.as_str()) {
        return Err("El tipo de archivo no está permitido para importación de texto.".to_string());
    }
    let mut bytes = Vec::with_capacity(file_metadata.len() as usize);
    fs::File::open(&path_buf)
        .map_err(|error| error.to_string())?
        .take(MAX_SOURCE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_SOURCE_BYTES {
        return Err("El archivo cambió y supera el límite seguro de 25 MiB.".to_string());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "El archivo no parece ser texto UTF-8.".to_string())?;
    Ok(DocumentImportResult {
        file_name,
        file_type: if extension.is_empty() {
            "text/plain".to_string()
        } else {
            format!("text/{extension}")
        },
        content,
        page_count: None,
        metadata: Some(serde_json::json!({ "sourcePath": path_buf.to_string_lossy() }).to_string()),
        warning: None,
    })
}

#[tauri::command]
pub fn get_activity_events(include_read: Option<bool>) -> Result<Vec<ActivityEvent>, String> {
    let conn = database::open_connection()?;
    purge_expired_notifications(&conn)?;
    let include_read = include_read.unwrap_or(false);
    let sql = if include_read {
        "SELECT id, category, title, message, source_type, source_id, severity, read, created_at FROM activity_events ORDER BY created_at DESC LIMIT 300"
    } else {
        "SELECT id, category, title, message, source_type, source_id, severity, read, created_at FROM activity_events WHERE read = 0 ORDER BY created_at DESC LIMIT 300"
    };
    let mut stmt = conn.prepare(sql).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ActivityEvent {
                id: row.get(0)?,
                category: row.get(1)?,
                title: row.get(2)?,
                message: row.get(3)?,
                source_type: row.get(4)?,
                source_id: row.get(5)?,
                severity: row.get(6)?,
                read: row.get::<_, i64>(7)? == 1,
                created_at: row.get(8)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

fn purge_expired_notifications(conn: &rusqlite::Connection) -> Result<(), String> {
    conn.execute(
        "DELETE FROM activity_events
         WHERE category = 'notifications'
           AND julianday(created_at) < julianday('now', '-1 day')",
        [],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_recent_notifications() -> Result<Vec<ActivityEvent>, String> {
    let conn = database::open_connection()?;
    purge_expired_notifications(&conn)?;
    let mut stmt = conn
        .prepare(
            "SELECT id, category, title, message, source_type, source_id, severity, read, created_at
             FROM activity_events
             WHERE category = 'notifications'
             ORDER BY created_at DESC",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ActivityEvent {
                id: row.get(0)?,
                category: row.get(1)?,
                title: row.get(2)?,
                message: row.get(3)?,
                source_type: row.get(4)?,
                source_id: row.get(5)?,
                severity: row.get(6)?,
                read: row.get::<_, i64>(7)? == 1,
                created_at: row.get(8)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn mark_activity_event_read(id: String, read: bool) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute(
        "UPDATE activity_events SET read = ?1 WHERE id = ?2",
        params![bool_to_int(read), id],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn mark_all_activity_read() -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("UPDATE activity_events SET read = 1", [])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_projects() -> Result<Vec<Project>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, description, status, target_date, created_at, updated_at
             FROM projects ORDER BY status = 'archived' ASC, updated_at DESC",
        )
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Project {
                id: row.get(0)?,
                name: row.get(1)?,
                description: row.get(2)?,
                status: row.get(3)?,
                target_date: row.get(4)?,
                created_at: row.get(5)?,
                updated_at: row.get(6)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_project(id: Option<String>, input: ProjectInput) -> Result<Project, String> {
    let name = input.name.trim();
    let status = input.status.unwrap_or_else(|| "active".to_string());
    if !valid_single_line(name, 300)
        || input
            .description
            .as_deref()
            .is_some_and(|value| !valid_multiline(value, 4_000))
        || input
            .target_date
            .as_deref()
            .is_some_and(|value| value.len() > 80 || !valid_date_or_datetime(value))
        || !matches!(
            status.as_str(),
            "active" | "paused" | "completed" | "archived"
        )
        || id.as_deref().is_some_and(|value| !valid_local_id(value))
    {
        return Err("Los datos del proyecto no son válidos.".to_string());
    }
    let mut conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let project_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO projects (id, name, description, status, target_date, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description,
            status = excluded.status, target_date = excluded.target_date, updated_at = excluded.updated_at",
        params![
            project_id,
            name,
            input.description,
            status,
            input.target_date,
            now
        ],
    )
    .map_err(|error| error.to_string())?;
    log_activity(
        &tx,
        "projects",
        "Proyecto actualizado",
        Some(name),
        Some("project"),
        Some(&project_id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    get_projects()?
        .into_iter()
        .find(|project| project.id == project_id)
        .ok_or("No se encontro el proyecto.".to_string())
}

#[tauri::command]
pub fn delete_project(id: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM projects WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_calendar_events() -> Result<Vec<CalendarEvent>, String> {
    read_calendar_events(None)
}

fn read_calendar_events(id: Option<&str>) -> Result<Vec<CalendarEvent>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, description, start_at, end_at, source_type, source_id, completed, created_at, updated_at
         FROM calendar_events WHERE (?1 IS NULL OR id = ?1) ORDER BY start_at ASC LIMIT 500",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([id], |row| {
            Ok(CalendarEvent {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                start_at: row.get(3)?,
                end_at: row.get(4)?,
                source_type: row.get(5)?,
                source_id: row.get(6)?,
                completed: row.get::<_, i64>(7)? == 1,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_calendar_event(
    id: Option<String>,
    input: CalendarEventInput,
) -> Result<CalendarEvent, String> {
    let title = input.title.trim();
    let start = parse_rfc3339(&input.start_at);
    let end = input.end_at.as_deref().and_then(parse_rfc3339);
    if !valid_single_line(title, 300)
        || input
            .description
            .as_deref()
            .is_some_and(|value| !valid_multiline(value, 4_000))
        || start.is_none()
        || input.end_at.is_some() && end.is_none()
        || end.zip(start).is_some_and(|(end, start)| end < start)
        || id.as_deref().is_some_and(|value| !valid_local_id(value))
    {
        return Err("Los datos o fechas del evento no son válidos.".to_string());
    }
    let mut conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let event_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO calendar_events (id, title, description, start_at, end_at, source_type, source_id, completed, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'manual', NULL, 0, ?6, ?6)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
            start_at = excluded.start_at, end_at = excluded.end_at, updated_at = excluded.updated_at",
        params![event_id, title, input.description, input.start_at, input.end_at, now],
    ).map_err(|error| error.to_string())?;
    log_activity(
        &tx,
        "calendar",
        "Evento actualizado",
        Some(title),
        Some("calendar_event"),
        Some(&event_id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    read_calendar_events(Some(&event_id))?
        .into_iter()
        .next()
        .ok_or("No se encontro el evento.".to_string())
}

#[tauri::command]
pub fn jarvis_record(kind: String, id: String) -> Result<serde_json::Value, String> {
    if !valid_local_id(&id) {
        return Err("Identificador de ficha inválido.".into());
    }
    let value = match kind.as_str() {
        "tasks" => serde_json::to_value(get_tasks()?.into_iter().find(|item| item.id == id)),
        "projects" => serde_json::to_value(get_projects()?.into_iter().find(|item| item.id == id)),
        "calendar" => serde_json::to_value(read_calendar_events(Some(&id))?.into_iter().next()),
        _ => return Err("Tipo de ficha inválido.".into()),
    }
    .map_err(|error| error.to_string())?;
    if value.is_null() {
        return Err("La ficha ya no está disponible en Appa.".into());
    }
    Ok(value)
}

#[tauri::command]
pub fn get_inbox_items(include_archived: Option<bool>) -> Result<Vec<InboxItem>, String> {
    let conn = database::open_connection()?;
    let include_archived = include_archived.unwrap_or(false);
    let sql = if include_archived {
        "SELECT id, text, source, archived, created_at, updated_at FROM inbox_items ORDER BY created_at DESC LIMIT 200"
    } else {
        "SELECT id, text, source, archived, created_at, updated_at FROM inbox_items WHERE archived = 0 ORDER BY created_at DESC LIMIT 200"
    };
    let mut stmt = conn.prepare(sql).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(InboxItem {
                id: row.get(0)?,
                text: row.get(1)?,
                source: row.get(2)?,
                archived: row.get::<_, i64>(3)? == 1,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn create_inbox_item(text: String, source: Option<String>) -> Result<InboxItem, String> {
    let trimmed = text.trim();
    let source = source.unwrap_or_else(|| "quick_capture".to_string());
    if trimmed.is_empty() || !valid_multiline(trimmed, 4_000) || !valid_single_line(&source, 80) {
        return Err("La captura o su origen no son válidos.".to_string());
    }
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO inbox_items (id, text, source, archived, created_at, updated_at) VALUES (?1, ?2, ?3, 0, ?4, ?4)",
        params![id, trimmed, source, now],
    )
    .map_err(|error| error.to_string())?;
    get_inbox_items(Some(true))?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or("No se encontro la captura creada.".to_string())
}

#[tauri::command]
pub fn archive_inbox_item(id: String, archived: bool) -> Result<InboxItem, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "UPDATE inbox_items SET archived = ?1, updated_at = ?2 WHERE id = ?3",
        params![bool_to_int(archived), now, id],
    )
    .map_err(|error| error.to_string())?;
    get_inbox_items(Some(true))?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or("No se encontro la captura.".to_string())
}

#[tauri::command]
pub fn delete_inbox_item(id: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM inbox_items WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_tasks() -> Result<Vec<Task>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, description, due_date, reminder_at, project_id, priority, category, completed, created_at, updated_at
         FROM tasks ORDER BY completed ASC, due_date IS NULL ASC, due_date ASC, created_at DESC",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Task {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                due_date: row.get(3)?,
                reminder_at: row.get(4)?,
                project_id: row.get(5)?,
                priority: row.get(6)?,
                category: row.get(7)?,
                completed: row.get::<_, i64>(8)? == 1,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn create_task(input: TaskInput) -> Result<Task, String> {
    let title = validate_task_input(&input)?;
    let mut conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let task = Task {
        id: Uuid::new_v4().to_string(),
        title,
        description: input.description,
        due_date: input.due_date,
        reminder_at: input.reminder_at,
        project_id: input.project_id,
        priority: input.priority,
        category: input.category,
        completed: false,
        created_at: now.clone(),
        updated_at: now,
    };
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "INSERT INTO tasks (id, title, description, due_date, reminder_at, project_id, priority, category, completed, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, ?9, ?10)",
        params![task.id, task.title, task.description, task.due_date, task.reminder_at, task.project_id, task.priority, task.category, task.created_at, task.updated_at],
    ).map_err(|error| error.to_string())?;
    if task.reminder_at.is_some() {
        tx.execute(
            "INSERT OR REPLACE INTO reminders (id, task_id, title, remind_at, completed, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
            params![format!("task-{}", task.id), task.id, task.title, task.reminder_at, task.created_at],
        ).map_err(|error| error.to_string())?;
    }
    log_activity(
        &tx,
        "tasks",
        "Tarea creada",
        Some(&task.title),
        Some("task"),
        Some(&task.id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(task)
}

#[tauri::command]
pub fn update_task(id: String, input: TaskInput) -> Result<Task, String> {
    if !valid_local_id(&id) {
        return Err("El identificador de la tarea no es válido.".to_string());
    }
    let title = validate_task_input(&input)?;
    let mut conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let changed = tx.execute(
        "UPDATE tasks SET title = ?1, description = ?2, due_date = ?3, reminder_at = ?4, project_id = ?5, priority = ?6, category = ?7, updated_at = ?8 WHERE id = ?9",
        params![title, input.description, input.due_date, input.reminder_at, input.project_id, input.priority, input.category, now, id],
    ).map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("No se encontró la tarea.".to_string());
    }
    if input.reminder_at.is_some() {
        tx.execute(
            "INSERT OR REPLACE INTO reminders (id, task_id, title, remind_at, completed, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
            params![format!("task-{id}"), id, title, input.reminder_at, now],
        ).map_err(|error| error.to_string())?;
    } else {
        tx.execute("DELETE FROM reminders WHERE task_id = ?1", params![id])
            .map_err(|error| error.to_string())?;
    }
    log_activity(
        &tx,
        "tasks",
        "Tarea actualizada",
        Some(&title),
        Some("task"),
        Some(&id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    get_tasks()?
        .into_iter()
        .find(|task| task.id == id)
        .ok_or("No se encontró la tarea.".to_string())
}

#[tauri::command]
pub fn toggle_task(id: String, completed: bool) -> Result<Task, String> {
    if !valid_local_id(&id) {
        return Err("El identificador de la tarea no es válido.".to_string());
    }
    let mut conn = database::open_connection()?;
    let current = conn
        .query_row(
            "SELECT completed FROM tasks WHERE id = ?1",
            params![id],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("No se encontró la tarea.".to_string())?
        == 1;
    if current == completed {
        return get_tasks()?
            .into_iter()
            .find(|task| task.id == id)
            .ok_or("No se encontró la tarea.".to_string());
    }
    let now = Utc::now().to_rfc3339();
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let changed = tx
        .execute(
            "UPDATE tasks SET completed = ?1, updated_at = ?2 WHERE id = ?3",
            params![bool_to_int(completed), now, id],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("No se encontró la tarea.".to_string());
    }
    if completed {
        tx.execute(
            "UPDATE reminders SET completed = 1, updated_at = ?1 WHERE task_id = ?2",
            params![now, id],
        )
        .map_err(|error| error.to_string())?;
    }
    log_activity(
        &tx,
        "tasks",
        if completed {
            "Tarea completada"
        } else {
            "Tarea reabierta"
        },
        None,
        Some("task"),
        Some(&id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    get_tasks()?
        .into_iter()
        .find(|task| task.id == id)
        .ok_or("No se encontró la tarea.".to_string())
}

#[tauri::command]
pub fn delete_task(id: String) -> Result<(), String> {
    database::open_connection()?
        .execute("DELETE FROM tasks WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_focus_sessions() -> Result<Vec<FocusSession>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, task_id, task_title, duration_minutes, remaining_seconds, status, started_at, planned_end_at, paused_at, paused_seconds, ended_at, completed
         FROM focus_sessions ORDER BY started_at DESC LIMIT 120",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(FocusSession {
                id: row.get(0)?,
                task_id: row.get(1)?,
                task_title: row.get(2)?,
                duration_minutes: row.get(3)?,
                remaining_seconds: row.get(4)?,
                status: row.get(5)?,
                started_at: row.get(6)?,
                planned_end_at: row.get(7)?,
                paused_at: row.get(8)?,
                paused_seconds: row.get(9)?,
                ended_at: row.get(10)?,
                completed: row.get::<_, i64>(11)? == 1,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn start_focus_session(
    task_id: Option<String>,
    task_title: Option<String>,
    duration_minutes: i64,
) -> Result<FocusSession, String> {
    if !(5..=180).contains(&duration_minutes) {
        return Err("La sesión Focus debe durar entre 5 y 180 minutos.".to_string());
    }
    if task_id.as_deref().is_some_and(|value| {
        value.is_empty() || value.len() > 128 || value.contains(['\0', '\r', '\n'])
    }) || task_title.as_deref().is_some_and(|value| {
        value.trim().is_empty()
            || value.chars().count() > 300
            || value.chars().any(char::is_control)
    }) {
        return Err("La tarea asociada a Focus no es válida.".to_string());
    }
    let mut conn = database::open_connection()?;
    if let Some(task_id) = task_id.as_deref() {
        let exists: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM tasks WHERE id = ?1)",
                params![task_id],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())?;
        if !exists {
            return Err("La tarea asociada a Focus no existe.".to_string());
        }
    }
    let now_dt = Utc::now();
    let now = now_dt.to_rfc3339();
    let planned_end_at = (now_dt + ChronoDuration::minutes(duration_minutes)).to_rfc3339();
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "UPDATE focus_sessions SET status = 'stopped', ended_at = COALESCE(ended_at, ?1)
         WHERE status IN ('active', 'paused')",
        params![now],
    )
    .map_err(|error| error.to_string())?;
    let session = FocusSession {
        id: Uuid::new_v4().to_string(),
        task_id,
        task_title,
        duration_minutes,
        remaining_seconds: duration_minutes * 60,
        status: "active".to_string(),
        started_at: now.clone(),
        planned_end_at: Some(planned_end_at),
        paused_at: None,
        paused_seconds: 0,
        ended_at: None,
        completed: false,
    };
    tx.execute(
        "INSERT INTO focus_sessions (id, task_id, task_title, duration_minutes, remaining_seconds, status, started_at, planned_end_at, paused_at, paused_seconds, ended_at, completed)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, 0, NULL, 0)",
        params![session.id, session.task_id, session.task_title, session.duration_minutes, session.remaining_seconds, session.status, session.started_at, session.planned_end_at],
    ).map_err(|error| error.to_string())?;
    log_activity(
        &tx,
        "focus",
        "Focus iniciado",
        session.task_title.as_deref(),
        Some("focus_session"),
        Some(&session.id),
        "info",
    )?;
    tx.commit().map_err(|error| error.to_string())?;
    Ok(session)
}

#[tauri::command]
pub fn update_focus_session(
    id: String,
    remaining_seconds: i64,
    status: String,
    completed: bool,
) -> Result<FocusSession, String> {
    if id.is_empty() || id.len() > 128 || id.contains(['\0', '\r', '\n']) {
        return Err("El identificador de Focus no es válido.".to_string());
    }
    if !matches!(
        status.as_str(),
        "active" | "paused" | "stopped" | "completed"
    ) {
        return Err("El estado de Focus no es válido.".to_string());
    }
    if completed != (status == "completed") {
        return Err("El estado y la marca de finalización de Focus no coinciden.".to_string());
    }
    let mut conn = database::open_connection()?;
    let current = get_focus_sessions()?
        .into_iter()
        .find(|session| session.id == id)
        .ok_or("No se encontró la sesión focus.".to_string())?;
    if remaining_seconds < 0 || remaining_seconds > current.duration_minutes.saturating_mul(60) {
        return Err("El tiempo restante de Focus está fuera del rango permitido.".to_string());
    }
    if matches!(current.status.as_str(), "completed" | "stopped") {
        if current.status == status && current.completed == completed {
            return Ok(current);
        }
        return Err("La sesión Focus ya terminó; inicia una nueva para continuar.".to_string());
    }
    let now_dt = Utc::now();
    let now = now_dt.to_rfc3339();
    let ended_at: Option<String> = if status == "completed" || status == "stopped" {
        Some(now.clone())
    } else {
        None
    };
    let planned_end_at: Option<String> = if status == "active" {
        Some((now_dt + ChronoDuration::seconds(remaining_seconds)).to_rfc3339())
    } else {
        None
    };
    let paused_at: Option<String> = if status == "paused" {
        Some(now.clone())
    } else {
        None
    };
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let changed = tx
        .execute(
            "UPDATE focus_sessions
         SET remaining_seconds = ?1,
             status = ?2,
             completed = ?3,
             planned_end_at = COALESCE(?4, planned_end_at),
             paused_at = ?5,
             ended_at = COALESCE(?6, ended_at)
         WHERE id = ?7",
            params![
                remaining_seconds,
                status,
                bool_to_int(completed),
                planned_end_at,
                paused_at,
                ended_at,
                id
            ],
        )
        .map_err(|error| error.to_string())?;
    if changed != 1 {
        return Err("No se encontró la sesión focus.".to_string());
    }
    if status == "completed" || status == "stopped" {
        log_activity(
            &tx,
            "focus",
            if completed {
                "Focus completado"
            } else {
                "Focus detenido"
            },
            None,
            Some("focus_session"),
            Some(&id),
            if completed { "success" } else { "info" },
        )?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    get_focus_sessions()?
        .into_iter()
        .find(|session| session.id == id)
        .ok_or("No se encontró la sesión focus.".to_string())
}

#[tauri::command]
pub fn get_dashboard_layout() -> Result<Vec<DashboardWidget>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT widget_id, position, visible, size, expanded FROM dashboard_layout ORDER BY position ASC",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(DashboardWidget {
                widget_id: row.get(0)?,
                position: row.get(1)?,
                visible: row.get::<_, i64>(2)? == 1,
                size: row.get(3)?,
                expanded: row.get::<_, i64>(4)? == 1,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_dashboard_layout(
    widgets: Vec<DashboardWidget>,
) -> Result<Vec<DashboardWidget>, String> {
    let mut conn = database::open_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let now = Utc::now().to_rfc3339();
    for widget in widgets {
        tx.execute(
            "INSERT INTO dashboard_layout (widget_id, position, visible, size, expanded, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(widget_id) DO UPDATE SET position = excluded.position, visible = excluded.visible, size = excluded.size, expanded = excluded.expanded, updated_at = excluded.updated_at",
            params![widget.widget_id, widget.position, bool_to_int(widget.visible), widget.size, bool_to_int(widget.expanded), now],
        ).map_err(|error| error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    get_dashboard_layout()
}

#[tauri::command]
pub fn restore_dashboard_layout() -> Result<Vec<DashboardWidget>, String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM dashboard_layout", [])
        .map_err(|error| error.to_string())?;
    database::init_database()?;
    get_dashboard_layout()
}

#[tauri::command]
pub fn get_news_sources() -> Result<Vec<NewsSource>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn
        .prepare("SELECT id, name, url, category, enabled FROM news_sources ORDER BY name")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(NewsSource {
                id: row.get(0)?,
                name: row.get(1)?,
                url: row.get(2)?,
                category: row.get(3)?,
                enabled: row.get::<_, i64>(4)? == 1,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_news_sources(sources: Vec<NewsSource>) -> Result<Vec<NewsSource>, String> {
    let mut conn = database::open_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    let now = Utc::now().to_rfc3339();
    tx.execute("DELETE FROM news_sources", [])
        .map_err(|error| error.to_string())?;
    for source in sources {
        tx.execute(
            "INSERT INTO news_sources (id, name, url, category, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                source.id,
                source.name,
                source.url,
                source.category,
                bool_to_int(source.enabled),
                now
            ],
        )
        .map_err(|error| error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    get_news_sources()
}

#[tauri::command]
pub fn get_cached_news_articles() -> Result<Vec<NewsArticle>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, source, category, summary, url, published_at, queried_at, read, favorite
         FROM news_articles ORDER BY published_at DESC, queried_at DESC LIMIT 180",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(NewsArticle {
                id: row.get(0)?,
                title: row.get(1)?,
                source: row.get(2)?,
                category: row.get(3)?,
                summary: row.get(4)?,
                url: row.get(5)?,
                published_at: row.get(6)?,
                queried_at: row.get(7)?,
                read: row.get::<_, i64>(8)? == 1,
                favorite: row.get::<_, i64>(9)? == 1,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_news_articles(articles: Vec<NewsArticle>) -> Result<Vec<NewsArticle>, String> {
    let mut conn = database::open_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    for article in articles {
        if article.title.trim().is_empty() || article.url.trim().is_empty() {
            continue;
        }
        tx.execute(
            "INSERT INTO news_articles (id, title, source, category, summary, url, published_at, queried_at, read, favorite)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(url) DO UPDATE SET title = excluded.title, source = excluded.source, category = excluded.category,
                summary = excluded.summary, published_at = excluded.published_at, queried_at = excluded.queried_at",
            params![article.id, article.title, article.source, article.category, article.summary, article.url, article.published_at, article.queried_at, bool_to_int(article.read), bool_to_int(article.favorite)],
        ).map_err(|error| error.to_string())?;
    }
    tx.commit().map_err(|error| error.to_string())?;
    get_cached_news_articles()
}

#[tauri::command]
pub fn update_news_article_state(
    id: String,
    read: Option<bool>,
    favorite: Option<bool>,
) -> Result<(), String> {
    let conn = database::open_connection()?;
    if let Some(value) = read {
        conn.execute(
            "UPDATE news_articles SET read = ?1 WHERE id = ?2",
            params![bool_to_int(value), id],
        )
        .map_err(|error| error.to_string())?;
    }
    if let Some(value) = favorite {
        conn.execute(
            "UPDATE news_articles SET favorite = ?1 WHERE id = ?2",
            params![bool_to_int(value), id],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn market_history_for(
    conn: &rusqlite::Connection,
    symbol: &str,
) -> SqlResult<Vec<MarketHistoryPoint>> {
    let mut stmt = conn.prepare("SELECT label, value FROM market_history WHERE symbol = ?1 ORDER BY recorded_at DESC LIMIT 60")?;
    let mut points = stmt
        .query_map(params![symbol], |row| {
            Ok(MarketHistoryPoint {
                label: row.get(0)?,
                value: row.get(1)?,
            })
        })?
        .collect::<SqlResult<Vec<_>>>()?;
    points.reverse();
    Ok(points)
}

#[tauri::command]
pub fn get_market_assets() -> Result<Vec<MarketAsset>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT a.symbol, a.name, a.asset_type, a.enabled, p.price, p.change_percent, p.open, p.high, p.low, p.volume, COALESCE(p.currency, 'USD'),
            COALESCE(p.provider, ''), COALESCE(p.status, 'pending'), COALESCE(p.data_quality, 'cache'), p.error, p.last_updated
         FROM market_assets a
         LEFT JOIN market_prices p ON p.symbol = a.symbol
         ORDER BY a.rowid ASC",
    ).map_err(|error| error.to_string())?;
    let basic = stmt
        .query_map([], |row| {
            let symbol: String = row.get(0)?;
            Ok(MarketAsset {
                history: Vec::new(),
                symbol,
                name: row.get(1)?,
                asset_type: row.get(2)?,
                enabled: row.get::<_, i64>(3)? == 1,
                price: row.get(4)?,
                change_percent: row.get(5)?,
                open: row.get(6)?,
                high: row.get(7)?,
                low: row.get(8)?,
                volume: row.get(9)?,
                currency: row.get(10)?,
                provider: row.get(11)?,
                status: row.get(12)?,
                data_quality: row.get(13)?,
                error: row.get(14)?,
                last_updated: row.get(15)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    let rows = basic
        .into_iter()
        .map(|mut asset| {
            asset.history = market_history_for(&conn, &asset.symbol).unwrap_or_default();
            asset
        })
        .collect::<Vec<_>>();
    Ok(rows)
}

#[tauri::command]
pub fn save_market_asset(input: MarketAssetInput) -> Result<Vec<MarketAsset>, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let symbol = normalized_market_symbol(&input.symbol)?;
    let inferred_type = if symbol.ends_with("-USD") {
        "crypto"
    } else if matches!(symbol.as_str(), "GLD" | "SLV") {
        "metal"
    } else if matches!(symbol.as_str(), "QQQ" | "SPY") || symbol.starts_with('^') {
        "index"
    } else {
        "stock"
    };
    conn.execute(
        "INSERT INTO market_assets (symbol, name, asset_type, enabled, created_at, updated_at)
         VALUES (?1, ?2, ?3, 1, ?4, ?4)
         ON CONFLICT(symbol) DO UPDATE SET name = excluded.name, asset_type = excluded.asset_type, enabled = 1, updated_at = excluded.updated_at",
        params![symbol, input.name.unwrap_or_else(|| symbol.clone()), input.asset_type.unwrap_or_else(|| inferred_type.to_string()), now],
    ).map_err(|error| error.to_string())?;
    get_market_assets()
}

#[tauri::command]
pub fn delete_market_asset(symbol: String) -> Result<Vec<MarketAsset>, String> {
    let conn = database::open_connection()?;
    conn.execute(
        "DELETE FROM market_assets WHERE symbol = ?1",
        params![symbol],
    )
    .map_err(|error| error.to_string())?;
    conn.execute(
        "DELETE FROM market_prices WHERE symbol = ?1",
        params![symbol],
    )
    .map_err(|error| error.to_string())?;
    conn.execute(
        "DELETE FROM market_history WHERE symbol = ?1",
        params![symbol],
    )
    .map_err(|error| error.to_string())?;
    get_market_assets()
}

#[tauri::command]
pub fn save_market_prices(assets: Vec<MarketAsset>) -> Result<Vec<MarketAsset>, String> {
    let mut conn = database::open_connection()?;
    let tx = conn.transaction().map_err(|error| error.to_string())?;
    for asset in assets {
        tx.execute(
            "INSERT INTO market_assets (symbol, name, asset_type, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, 1, ?4, ?4)
             ON CONFLICT(symbol) DO UPDATE SET name = excluded.name, asset_type = excluded.asset_type, updated_at = excluded.updated_at",
            params![asset.symbol, asset.name, asset.asset_type, Utc::now().to_rfc3339()],
        ).map_err(|error| error.to_string())?;
        tx.execute(
            "INSERT INTO market_prices (symbol, name, asset_type, price, change_percent, open, high, low, volume, currency, provider, status, data_quality, error, last_updated)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(symbol) DO UPDATE SET name = excluded.name, asset_type = excluded.asset_type, price = excluded.price,
                change_percent = excluded.change_percent, open = excluded.open, high = excluded.high, low = excluded.low, volume = excluded.volume,
                currency = excluded.currency, provider = excluded.provider, status = excluded.status, data_quality = excluded.data_quality,
                error = excluded.error, last_updated = excluded.last_updated",
            params![asset.symbol, asset.name, asset.asset_type, asset.price, asset.change_percent, asset.open, asset.high, asset.low, asset.volume, asset.currency, asset.provider, asset.status, asset.data_quality, asset.error, asset.last_updated],
        ).map_err(|error| error.to_string())?;
        if asset.status == "updated" && !asset.history.is_empty() {
            tx.execute(
                "DELETE FROM market_history WHERE symbol = ?1",
                params![asset.symbol],
            )
            .map_err(|error| error.to_string())?;
            let history_start = asset.history.len().saturating_sub(60);
            for point in &asset.history[history_start..] {
                tx.execute(
                    "INSERT OR REPLACE INTO market_history (id, symbol, label, value, recorded_at)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![
                        format!("market:{}:{}", asset.symbol, point.label),
                        asset.symbol,
                        point.label,
                        point.value,
                        format!("{}T00:00:00Z", point.label)
                    ],
                )
                .map_err(|error| error.to_string())?;
            }
        } else if asset.history.is_empty() {
            if let (Some(price), Some(updated)) = (asset.price, asset.last_updated.clone()) {
                tx.execute(
                    "INSERT INTO market_history (id, symbol, label, value, recorded_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![Uuid::new_v4().to_string(), asset.symbol, updated.chars().take(16).collect::<String>(), price, updated],
                ).map_err(|error| error.to_string())?;
                tx.execute(
                    "DELETE FROM market_history WHERE symbol = ?1 AND id NOT IN (
                        SELECT id FROM market_history WHERE symbol = ?1 ORDER BY recorded_at DESC LIMIT 60
                     )",
                    params![asset.symbol],
                ).map_err(|error| error.to_string())?;
            }
        }
    }
    tx.commit().map_err(|error| error.to_string())?;
    get_market_assets()
}

#[tauri::command]
pub fn get_job_searches() -> Result<Vec<JobSearch>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, location, mode, level, source, notes, created_at, updated_at FROM job_searches ORDER BY created_at DESC",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(JobSearch {
                id: row.get(0)?,
                title: row.get(1)?,
                location: row.get(2)?,
                mode: row.get(3)?,
                level: row.get(4)?,
                source: row.get(5)?,
                notes: row.get(6)?,
                created_at: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn create_job_search(input: JobSearchInput) -> Result<JobSearch, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let search = JobSearch {
        id: Uuid::new_v4().to_string(),
        title: input.title.trim().to_string(),
        location: input.location,
        mode: input.mode,
        level: input.level,
        source: input.source,
        notes: input.notes,
        created_at: now.clone(),
        updated_at: now,
    };
    if search.title.is_empty() {
        return Err("La búsqueda necesita un cargo.".to_string());
    }
    conn.execute(
        "INSERT INTO job_searches (id, title, location, mode, level, source, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![search.id, search.title, search.location, search.mode, search.level, search.source, search.notes, search.created_at, search.updated_at],
    ).map_err(|error| error.to_string())?;
    Ok(search)
}

#[tauri::command]
pub fn delete_job_search(id: String) -> Result<(), String> {
    database::open_connection()?
        .execute("DELETE FROM job_searches WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_job_listings() -> Result<Vec<JobListing>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare(
        "SELECT id, title, company, location, mode, level, source, url, description, notes, score, matches, gaps, checklist, status, posted_at, saved_at, applied_at, updated_at
         FROM job_listings ORDER BY COALESCE(saved_at, applied_at, posted_at, updated_at) DESC",
    ).map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(JobListing {
                id: row.get(0)?,
                title: row.get(1)?,
                company: row.get(2)?,
                location: row.get(3)?,
                mode: row.get(4)?,
                level: row.get(5)?,
                source: row.get(6)?,
                url: row.get(7)?,
                description: row.get(8)?,
                notes: row.get(9)?,
                score: row.get(10)?,
                matches: row.get(11)?,
                gaps: row.get(12)?,
                checklist: row.get(13)?,
                status: row.get(14)?,
                posted_at: row.get(15)?,
                saved_at: row.get(16)?,
                applied_at: row.get(17)?,
                updated_at: row.get(18)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn upsert_job_listing(input: JobListingInput) -> Result<JobListing, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let status = input.status.unwrap_or_else(|| "saved".to_string());
    let saved_at: Option<String> = if status == "saved" || status == "applied" {
        Some(now.clone())
    } else {
        None
    };
    let applied_at: Option<String> = if status == "applied" {
        Some(now.clone())
    } else {
        None
    };
    conn.execute(
        "INSERT INTO job_listings (id, title, company, location, mode, level, source, url, description, notes, score, matches, gaps, checklist, status, posted_at, saved_at, applied_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, company = excluded.company, location = excluded.location,
            mode = excluded.mode, level = excluded.level, source = excluded.source, url = excluded.url, description = excluded.description,
            notes = excluded.notes, score = COALESCE(excluded.score, job_listings.score), matches = COALESCE(excluded.matches, job_listings.matches),
            gaps = COALESCE(excluded.gaps, job_listings.gaps), checklist = COALESCE(excluded.checklist, job_listings.checklist),
            status = excluded.status, posted_at = excluded.posted_at,
            saved_at = COALESCE(excluded.saved_at, job_listings.saved_at), applied_at = COALESCE(excluded.applied_at, job_listings.applied_at),
            updated_at = excluded.updated_at",
        params![id, input.title, input.company, input.location, input.mode, input.level, input.source, input.url, input.description, input.notes, input.score, input.matches, input.gaps, input.checklist, status, input.posted_at, saved_at, applied_at, now],
    ).map_err(|error| error.to_string())?;
    get_job_listings()?
        .into_iter()
        .find(|job| job.id == id)
        .ok_or("No se encontró el empleo.".to_string())
}

#[tauri::command]
pub fn update_job_status(
    id: String,
    status: String,
    notes: Option<String>,
) -> Result<JobListing, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let saved_at: Option<String> = if status == "saved" || status == "applied" {
        Some(now.clone())
    } else {
        None
    };
    let applied_at: Option<String> = if status == "applied" {
        Some(now.clone())
    } else {
        None
    };
    conn.execute(
        "UPDATE job_listings SET status = ?1, notes = COALESCE(?2, notes), saved_at = COALESCE(?3, saved_at), applied_at = COALESCE(?4, applied_at), updated_at = ?5 WHERE id = ?6",
        params![status, notes, saved_at, applied_at, now, id],
    ).map_err(|error| error.to_string())?;
    get_job_listings()?
        .into_iter()
        .find(|job| job.id == id)
        .ok_or("No se encontró el empleo.".to_string())
}

fn score_job(
    search: &JobSearch,
    title: &str,
    description: &str,
    location: &str,
) -> (i64, String, String) {
    let haystack = format!("{title} {description} {location}").to_lowercase();
    let terms = search
        .title
        .split_whitespace()
        .filter(|term| term.len() > 2)
        .map(|term| term.to_lowercase())
        .collect::<Vec<_>>();
    let mut score: i64 = 35;
    let mut matches = Vec::new();
    for term in terms {
        if haystack.contains(&term) {
            score += 12;
            matches.push(term);
        }
    }
    if search.mode == "remoto" && haystack.contains("remote") {
        score += 15;
        matches.push("remote".to_string());
    }
    if let Some(search_location) = &search.location {
        if !search_location.is_empty() && haystack.contains(&search_location.to_lowercase()) {
            score += 10;
            matches.push(search_location.clone());
        }
    }
    let gaps = if matches.is_empty() {
        "No se detectaron coincidencias fuertes con la busqueda.".to_string()
    } else {
        "Revisar requisitos especificos y ajustar CV a palabras clave.".to_string()
    };
    (score.clamp(0, 100), matches.join(", "), gaps)
}

#[tauri::command]
pub fn run_job_search_backend(search: JobSearch) -> Result<Vec<JobListing>, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("Appa/2.0 local desktop assistant")
        .build()
        .map_err(|error| error.to_string())?;
    let mut found: Vec<JobListingInput> = Vec::new();
    let query = search.title.replace(' ', "%20");

    if search.mode != "presencial" {
        let url = format!("https://remotive.com/api/remote-jobs?search={query}");
        if let Ok(text) = client
            .get(url)
            .send()
            .and_then(|response| response.error_for_status())
            .and_then(|response| response.text())
        {
            #[derive(Deserialize)]
            struct RemotiveResponse {
                jobs: Option<Vec<RemotiveJob>>,
            }
            #[derive(Deserialize)]
            struct RemotiveJob {
                id: i64,
                title: String,
                company_name: String,
                candidate_required_location: String,
                url: String,
                description: String,
                publication_date: String,
            }
            if let Ok(payload) = serde_json::from_str::<RemotiveResponse>(&text) {
                for job in payload.jobs.unwrap_or_default().into_iter().take(24) {
                    let description = shorten(&html_to_text(&job.description), 700);
                    let (score, matches, gaps) = score_job(
                        &search,
                        &job.title,
                        &description,
                        &job.candidate_required_location,
                    );
                    found.push(JobListingInput {
                        id: Some(format!("remotive-{}", job.id)),
                        title: job.title,
                        company: job.company_name,
                        location: Some(job.candidate_required_location),
                        mode: Some("remoto".to_string()),
                        level: Some(if search.level == "cualquiera" { "junior".to_string() } else { search.level.clone() }),
                        source: Some("Remotive".to_string()),
                        url: Some(job.url),
                        description: Some(description),
                        notes: None,
                        score: Some(score),
                        matches: Some(matches),
                        gaps: Some(gaps),
                        checklist: Some("Revisar requisitos\nAjustar CV\nPreparar carta\nAplicar y registrar fecha".to_string()),
                        status: Some("result".to_string()),
                        posted_at: Some(job.publication_date),
                    });
                }
            }
        }
    }

    if let Ok(text) = client
        .get("https://www.arbeitnow.com/api/job-board-api")
        .send()
        .and_then(|response| response.error_for_status())
        .and_then(|response| response.text())
    {
        #[derive(Deserialize)]
        struct ArbeitResponse {
            data: Option<Vec<ArbeitJob>>,
        }
        #[derive(Deserialize)]
        struct ArbeitJob {
            slug: String,
            title: String,
            company_name: String,
            location: String,
            remote: bool,
            url: String,
            description: String,
            created_at: i64,
        }
        if let Ok(payload) = serde_json::from_str::<ArbeitResponse>(&text) {
            let terms = search
                .title
                .to_lowercase()
                .split_whitespace()
                .map(str::to_string)
                .collect::<Vec<_>>();
            for job in payload
                .data
                .unwrap_or_default()
                .into_iter()
                .filter(|job| {
                    let text = format!("{} {} {}", job.title, job.company_name, job.location)
                        .to_lowercase();
                    terms.iter().any(|term| text.contains(term))
                })
                .take(24)
            {
                let description = shorten(&html_to_text(&job.description), 700);
                let mode = if job.remote { "remoto" } else { "presencial" };
                let (score, matches, gaps) =
                    score_job(&search, &job.title, &description, &job.location);
                found.push(JobListingInput {
                    id: Some(format!("arbeitnow-{}", job.slug)),
                    title: job.title,
                    company: job.company_name,
                    location: Some(job.location),
                    mode: Some(mode.to_string()),
                    level: Some(if search.level == "cualquiera" {
                        "junior".to_string()
                    } else {
                        search.level.clone()
                    }),
                    source: Some("Arbeitnow".to_string()),
                    url: Some(job.url),
                    description: Some(description),
                    notes: None,
                    score: Some(score),
                    matches: Some(matches),
                    gaps: Some(gaps),
                    checklist: Some(
                        "Validar empresa\nAjustar CV\nPreparar preguntas\nAplicar".to_string(),
                    ),
                    status: Some("result".to_string()),
                    posted_at: Some(
                        DateTime::<Utc>::from_timestamp(job.created_at, 0)
                            .unwrap_or_else(Utc::now)
                            .to_rfc3339(),
                    ),
                });
            }
        }
    }

    let existing_status = get_job_listings()?
        .into_iter()
        .map(|item| (item.id, item.status))
        .collect::<std::collections::HashMap<_, _>>();
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for mut item in found {
        let identifier = item.id.clone().unwrap_or_else(|| {
            format!(
                "{}:{}",
                item.source.clone().unwrap_or_default(),
                item.url.clone().unwrap_or_default()
            )
        });
        if !seen.insert(identifier.clone()) {
            continue;
        }
        if let Some(status) = existing_status.get(&identifier) {
            item.status = Some(status.clone());
        }
        results.push(upsert_job_listing(item)?);
    }
    results.sort_by(|left, right| right.score.unwrap_or(0).cmp(&left.score.unwrap_or(0)));
    Ok(results)
}

#[tauri::command]
pub fn get_ai_conversations() -> Result<Vec<AiConversation>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare("SELECT id, title, created_at, updated_at FROM ai_conversations ORDER BY updated_at DESC")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(AiConversation {
                id: row.get(0)?,
                title: row.get(1)?,
                created_at: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn create_ai_conversation(title: String) -> Result<AiConversation, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let conversation = AiConversation {
        id: Uuid::new_v4().to_string(),
        title: if title.trim().is_empty() {
            "Conversación Appa AI".to_string()
        } else {
            title.trim().to_string()
        },
        created_at: now.clone(),
        updated_at: now,
    };
    conn.execute(
        "INSERT INTO ai_conversations (id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)",
        params![
            conversation.id,
            conversation.title,
            conversation.created_at,
            conversation.updated_at
        ],
    )
    .map_err(|error| error.to_string())?;
    Ok(conversation)
}

#[tauri::command]
pub fn get_ai_messages(conversation_id: String) -> Result<Vec<AiMessageRecord>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare("SELECT id, conversation_id, role, content, created_at FROM ai_messages WHERE conversation_id = ?1 ORDER BY created_at ASC")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map(params![conversation_id], |row| {
            Ok(AiMessageRecord {
                id: row.get(0)?,
                conversation_id: row.get(1)?,
                role: row.get(2)?,
                content: row.get(3)?,
                created_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_ai_message(
    conversation_id: String,
    role: String,
    content: String,
) -> Result<AiMessageRecord, String> {
    let conn = database::open_connection()?;
    let existing = conn
        .query_row(
            "SELECT id FROM ai_conversations WHERE id = ?1",
            params![conversation_id],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if existing.is_none() {
        return Err("La conversación no existe.".to_string());
    }
    let now = Utc::now().to_rfc3339();
    let message = AiMessageRecord {
        id: Uuid::new_v4().to_string(),
        conversation_id,
        role,
        content,
        created_at: now.clone(),
    };
    conn.execute(
        "INSERT INTO ai_messages (id, conversation_id, role, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![message.id, message.conversation_id, message.role, message.content, message.created_at],
    ).map_err(|error| error.to_string())?;
    conn.execute(
        "UPDATE ai_conversations SET updated_at = ?1 WHERE id = ?2",
        params![now, message.conversation_id],
    )
    .map_err(|error| error.to_string())?;
    Ok(message)
}

#[tauri::command]
pub fn clear_ai_history() -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM ai_messages", [])
        .map_err(|error| error.to_string())?;
    conn.execute("DELETE FROM ai_conversations", [])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn save_ai_plan(input: AiPlanInput) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute(
        "INSERT INTO ai_generated_plans (id, source_type, source_name, content, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![Uuid::new_v4().to_string(), input.source_type, input.source_name, input.content, Utc::now().to_rfc3339()],
    ).map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_python_exercises() -> Result<Vec<PythonExercise>, String> {
    let conn = database::open_connection()?;
    let mut stmt = conn.prepare("SELECT id, title, code, created_at, updated_at FROM python_exercises ORDER BY updated_at DESC")
        .map_err(|error| error.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(PythonExercise {
                id: row.get(0)?,
                title: row.get(1)?,
                code: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<SqlResult<Vec<_>>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

#[tauri::command]
pub fn save_python_exercise(
    id: Option<String>,
    title: String,
    code: String,
) -> Result<PythonExercise, String> {
    let conn = database::open_connection()?;
    let now = Utc::now().to_rfc3339();
    let exercise_id = id.unwrap_or_else(|| Uuid::new_v4().to_string());
    conn.execute(
        "INSERT INTO python_exercises (id, title, code, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, code = excluded.code, updated_at = excluded.updated_at",
        params![exercise_id, title, code, now],
    ).map_err(|error| error.to_string())?;
    get_python_exercises()?
        .into_iter()
        .find(|item| item.id == exercise_id)
        .ok_or("No se encontró el ejercicio.".to_string())
}

#[tauri::command]
pub fn get_python_results(
    exercise_id: Option<String>,
) -> Result<Vec<PythonExecutionResult>, String> {
    let conn = database::open_connection()?;
    let sql = if exercise_id.is_some() {
        "SELECT id, exercise_id, stdout, stderr, exit_code, timed_out, duration_ms, created_at FROM python_execution_results WHERE exercise_id = ?1 ORDER BY created_at DESC LIMIT 30"
    } else {
        "SELECT id, exercise_id, stdout, stderr, exit_code, timed_out, duration_ms, created_at FROM python_execution_results ORDER BY created_at DESC LIMIT 30"
    };
    let mut stmt = conn.prepare(sql).map_err(|error| error.to_string())?;
    let mapper = |row: &rusqlite::Row| {
        Ok(PythonExecutionResult {
            id: row.get(0)?,
            exercise_id: row.get(1)?,
            stdout: row.get(2)?,
            stderr: row.get(3)?,
            exit_code: row.get(4)?,
            timed_out: row.get::<_, i64>(5)? == 1,
            duration_ms: row.get(6)?,
            created_at: row.get(7)?,
        })
    };
    if let Some(id) = exercise_id {
        let rows = stmt
            .query_map(params![id], mapper)
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    } else {
        let rows = stmt
            .query_map([], mapper)
            .map_err(|error| error.to_string())?
            .collect::<SqlResult<Vec<_>>>()
            .map_err(|error| error.to_string())?;
        Ok(rows)
    }
}

#[derive(Debug, Clone)]
struct ResolvedPython {
    path: PathBuf,
    launcher: bool,
    version: String,
}

static PYTHON_INTERPRETERS: OnceLock<Vec<ResolvedPython>> = OnceLock::new();

fn is_python_file_name(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if cfg!(target_os = "windows") {
        matches!(name.as_str(), "python.exe" | "python3.exe" | "py.exe")
    } else {
        matches!(name.as_str(), "python" | "python3" | "py")
    }
}

fn trusted_python_path(
    path: &Path,
    current_dir: Option<&Path>,
    desktop: Option<&Path>,
) -> Option<PathBuf> {
    if !path.is_absolute() || !is_python_file_name(path) {
        return None;
    }
    let canonical = path.canonicalize().ok()?;
    if !canonical.is_file()
        || current_dir.is_some_and(|root| canonical.starts_with(root))
        || desktop.is_some_and(|root| canonical.starts_with(root))
    {
        return None;
    }
    Some(canonical)
}

fn discover_python_paths() -> Vec<PathBuf> {
    let current_dir = std::env::current_dir()
        .ok()
        .and_then(|path| path.canonicalize().ok());
    let desktop = dirs::desktop_dir().and_then(|path| path.canonicalize().ok());
    let executable_names: &[&str] = if cfg!(target_os = "windows") {
        &["python.exe", "python3.exe", "py.exe"]
    } else {
        &["python", "python3", "py"]
    };
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        for directory in std::env::split_paths(&path).filter(|path| path.is_absolute()) {
            for name in executable_names {
                candidates.push(directory.join(name));
            }
        }
    }
    if cfg!(target_os = "windows") {
        if let Some(root) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(root).join("Programs/Python/Launcher/py.exe"));
        }
        if let Some(root) = std::env::var_os("SystemRoot") {
            let root = PathBuf::from(root);
            candidates.push(root.join("py.exe"));
            candidates.push(root.join("System32/py.exe"));
        }
    }
    let mut seen = HashSet::new();
    candidates
        .into_iter()
        .filter_map(|path| trusted_python_path(&path, current_dir.as_deref(), desktop.as_deref()))
        .filter(|path| seen.insert(path.to_string_lossy().to_ascii_lowercase()))
        .collect()
}

fn inspect_python(path: PathBuf) -> Option<ResolvedPython> {
    let launcher = path
        .file_name()
        .and_then(|value| value.to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("py.exe") || name == "py");
    let mut command = Command::new(&path);
    if launcher {
        command.arg("-3");
    }
    let output = command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(if output.stdout.is_empty() {
        &output.stderr
    } else {
        &output.stdout
    })
    .trim()
    .chars()
    .take(160)
    .collect::<String>();
    if !version.to_ascii_lowercase().starts_with("python ") {
        return None;
    }
    Some(ResolvedPython {
        path,
        launcher,
        version,
    })
}

fn python_interpreters() -> &'static Vec<ResolvedPython> {
    PYTHON_INTERPRETERS.get_or_init(|| {
        discover_python_paths()
            .into_iter()
            .filter_map(inspect_python)
            .collect()
    })
}

#[tauri::command]
pub fn detect_python_interpreters() -> Result<Vec<PythonInterpreter>, String> {
    Ok(python_interpreters()
        .iter()
        .map(|candidate| PythonInterpreter {
            command: candidate.path.to_string_lossy().to_string(),
            version: candidate.version.clone(),
            available: true,
        })
        .collect())
}

#[tauri::command]
pub fn delete_python_exercise(id: String) -> Result<(), String> {
    let conn = database::open_connection()?;
    conn.execute("DELETE FROM python_exercises WHERE id = ?1", params![id])
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn duplicate_python_exercise(id: String) -> Result<PythonExercise, String> {
    let source = get_python_exercises()?
        .into_iter()
        .find(|exercise| exercise.id == id)
        .ok_or("No se encontro el ejercicio.".to_string())?;
    save_python_exercise(None, format!("{} copia", source.title), source.code)
}

struct EphemeralFile(PathBuf);

impl Drop for EphemeralFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn selected_python(requested: Option<&str>) -> Result<&'static ResolvedPython, String> {
    let candidates = python_interpreters();
    if candidates.is_empty() {
        return Err("No se detectó un intérprete Python confiable.".to_string());
    }
    let Some(requested) = requested else {
        return Ok(&candidates[0]);
    };
    if requested.is_empty()
        || requested.len() > 1_024
        || requested.chars().any(|character| character.is_control())
    {
        return Err("El intérprete solicitado no es válido.".to_string());
    }
    let requested_lower = requested.to_ascii_lowercase();
    candidates
        .iter()
        .find(|candidate| {
            let full_path = candidate.path.to_string_lossy().to_ascii_lowercase();
            let file_name = candidate
                .path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            full_path == requested_lower
                || (matches!(requested_lower.as_str(), "python" | "python3" | "py")
                    && file_name.trim_end_matches(".exe") == requested_lower)
        })
        .ok_or("El intérprete no pertenece a la lista segura detectada por Appa.".to_string())
}

fn drain_process_output<R: Read>(mut reader: R, limit: usize) -> Result<(Vec<u8>, bool), String> {
    let mut kept = Vec::with_capacity(limit.min(8 * 1024));
    let mut truncated = false;
    let mut chunk = [0_u8; 8 * 1024];
    loop {
        let count = reader.read(&mut chunk).map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        let remaining = limit.saturating_sub(kept.len());
        if remaining > 0 {
            kept.extend_from_slice(&chunk[..count.min(remaining)]);
        }
        if count > remaining {
            truncated = true;
        }
    }
    Ok((kept, truncated))
}

fn terminate_python_process(child: &mut std::process::Child) {
    #[cfg(target_os = "windows")]
    {
        if let Some(taskkill) = windows_system_tool("taskkill.exe") {
            let _ = Command::new(taskkill)
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    let _ = child.kill();
}

#[cfg(target_os = "windows")]
fn windows_system_tool(name: &str) -> Option<PathBuf> {
    let root = PathBuf::from(std::env::var_os("SystemRoot")?)
        .canonicalize()
        .ok()?;
    let tool = root.join("System32").join(name).canonicalize().ok()?;
    (tool.is_file() && tool.starts_with(root)).then_some(tool)
}

#[tauri::command]
pub fn run_python_code(input: PythonRunInput) -> Result<PythonExecutionResult, String> {
    if input.code.trim().is_empty() {
        return Err("No hay código Python para ejecutar.".to_string());
    }
    if input.code.len() > 120_000 {
        return Err("El codigo supera el limite permitido para una ejecucion local.".to_string());
    }
    let timeout = Duration::from_secs(input.timeout_seconds.unwrap_or(6).clamp(1, 20));
    let interpreter = selected_python(input.interpreter.as_deref())?;
    let temp_path = ensure_subdir("runtime")?.join(format!("appa-python-{}.py", Uuid::new_v4()));
    let _temp_guard = EphemeralFile(temp_path.clone());
    fs::write(&temp_path, &input.code).map_err(|error| error.to_string())?;
    let start = Instant::now();
    let mut command = Command::new(&interpreter.path);
    if interpreter.launcher {
        command.arg("-3");
    }
    let mut child = command
        .arg(&temp_path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("No se pudo iniciar Python: {error}"))?;
    let Some(stdout) = child.stdout.take() else {
        terminate_python_process(&mut child);
        return Err("No se pudo capturar stdout de Python.".to_string());
    };
    let Some(stderr) = child.stderr.take() else {
        terminate_python_process(&mut child);
        return Err("No se pudo capturar stderr de Python.".to_string());
    };
    let stdout_drain = std::thread::Builder::new()
        .name("appa-python-stdout".to_string())
        .spawn(move || drain_process_output(stdout, 60_000))
        .map_err(|error| {
            terminate_python_process(&mut child);
            format!("No se pudo leer stdout de Python: {error}")
        })?;
    let stderr_drain = match std::thread::Builder::new()
        .name("appa-python-stderr".to_string())
        .spawn(move || drain_process_output(stderr, 60_000))
    {
        Ok(handle) => handle,
        Err(error) => {
            terminate_python_process(&mut child);
            let _ = stdout_drain.join();
            return Err(format!("No se pudo leer stderr de Python: {error}"));
        }
    };

    let mut timed_out = false;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {}
            Err(error) => {
                terminate_python_process(&mut child);
                let _ = stdout_drain.join();
                let _ = stderr_drain.join();
                return Err(error.to_string());
            }
        }
        if start.elapsed() >= timeout {
            timed_out = true;
            terminate_python_process(&mut child);
            break;
        }
        std::thread::sleep(Duration::from_millis(40));
    }

    let status = match child.wait() {
        Ok(status) => status,
        Err(error) => {
            terminate_python_process(&mut child);
            let _ = stdout_drain.join();
            let _ = stderr_drain.join();
            return Err(error.to_string());
        }
    };
    let (stdout_bytes, stdout_truncated) = stdout_drain
        .join()
        .map_err(|_| "El lector de stdout de Python falló.".to_string())??;
    let (stderr_bytes, stderr_truncated) = stderr_drain
        .join()
        .map_err(|_| "El lector de stderr de Python falló.".to_string())??;
    let mut stdout = String::from_utf8_lossy(&stdout_bytes).to_string();
    let mut stderr = String::from_utf8_lossy(&stderr_bytes).to_string();
    if stdout_truncated {
        stdout.push_str("\n[Salida truncada por Appa]");
    }
    if stderr_truncated {
        stderr.push_str("\n[Error truncado por Appa]");
    }
    let result = PythonExecutionResult {
        id: Uuid::new_v4().to_string(),
        exercise_id: input.exercise_id,
        stdout,
        stderr: if timed_out {
            if !stderr.is_empty() {
                stderr.push('\n');
            }
            stderr.push_str("Ejecución detenida por timeout.");
            stderr
        } else {
            stderr
        },
        exit_code: status.code(),
        timed_out,
        duration_ms: start.elapsed().as_millis() as i64,
        created_at: Utc::now().to_rfc3339(),
    };
    let conn = database::open_connection()?;
    conn.execute(
        "INSERT INTO python_execution_results (id, exercise_id, stdout, stderr, exit_code, timed_out, duration_ms, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![result.id, result.exercise_id, result.stdout, result.stderr, result.exit_code, bool_to_int(result.timed_out), result.duration_ms, result.created_at],
    ).map_err(|error| error.to_string())?;
    Ok(result)
}

#[tauri::command]
pub fn fetch_url(url: String) -> Result<String, String> {
    const MAX_FETCH_BYTES: u64 = 4 * 1024 * 1024;
    let url = validated_http_url(&url, false)?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .user_agent("Appa/2.0 local desktop assistant")
        .build()
        .map_err(|error| error.to_string())?;
    let response = client.get(url).send().map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "La fuente respondió con estado {}",
            response.status()
        ));
    }
    if let Some(content_type) = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
    {
        let media_type = content_type.split(';').next().unwrap_or("").trim();
        if !(media_type.starts_with("text/")
            || matches!(
                media_type,
                "application/json"
                    | "application/xml"
                    | "application/rss+xml"
                    | "application/atom+xml"
            ))
        {
            return Err("La fuente devolvió un formato binario no permitido.".to_string());
        }
    }
    let bytes = read_response_limited(response, MAX_FETCH_BYTES)?;
    Ok(String::from_utf8_lossy(&bytes).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    static DATA_DIR_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    struct DataDirGuard {
        previous: Option<std::ffi::OsString>,
        root: PathBuf,
    }

    impl Drop for DataDirGuard {
        fn drop(&mut self) {
            if let Some(previous) = self.previous.take() {
                std::env::set_var("APPA_DATA_DIR", previous);
            } else {
                std::env::remove_var("APPA_DATA_DIR");
            }
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn isolated_data_dir() -> DataDirGuard {
        let root = std::env::current_dir()
            .expect("current dir")
            .join("target")
            .join(format!("appa-test-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&root).expect("isolated data dir");
        let root = root.canonicalize().expect("canonical test path");
        let previous = std::env::var_os("APPA_DATA_DIR");
        std::env::set_var("APPA_DATA_DIR", &root);
        DataDirGuard { previous, root }
    }

    #[test]
    fn backup_reset_reminders_and_focus_are_safe_on_isolated_database() {
        let _serial = DATA_DIR_TEST_LOCK.lock().unwrap();
        let guard = isolated_data_dir();
        database::init_database().expect("isolated schema");
        let reminder_at = (Utc::now() - ChronoDuration::minutes(1)).to_rfc3339();
        let task = create_task(TaskInput {
            title: "Tarea aislada".to_string(),
            description: Some("No pertenece a la base personal".to_string()),
            due_date: None,
            reminder_at: Some(reminder_at),
            project_id: None,
            priority: "media".to_string(),
            category: "personal".to_string(),
        })
        .expect("task");

        let first = create_manual_backup().expect("first WAL-safe backup");
        let second = create_manual_backup().expect("second unique backup");
        assert_ne!(first.file_name, second.file_name);
        assert!(PathBuf::from(&first.path).starts_with(&guard.root));
        let backup =
            rusqlite::Connection::open_with_flags(&first.path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                .expect("open backup");
        let integrity: String = backup
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        let backed_up_tasks: i64 = backup
            .query_row("SELECT COUNT(*) FROM tasks", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
        assert_eq!(backed_up_tasks, 1);

        let mut connection = database::open_connection().unwrap();
        assert_eq!(
            claim_due_reminders(&mut connection, Utc::now())
                .unwrap()
                .len(),
            1
        );
        assert!(claim_due_reminders(&mut connection, Utc::now())
            .unwrap()
            .is_empty());

        let focus = start_focus_session(Some(task.id), Some(task.title), 5).expect("focus");
        let completed = update_focus_session(focus.id.clone(), 0, "completed".into(), true)
            .expect("complete focus");
        assert!(completed.completed);
        let repeated = update_focus_session(focus.id, 0, "completed".into(), true)
            .expect("idempotent completion");
        assert!(repeated.completed);
        let completion_logs: i64 = database::open_connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM activity_events WHERE title = 'Focus completado'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(completion_logs, 1);

        reset_local_data().expect("transactional reset with backup");
        assert!(get_tasks().unwrap().is_empty());
        assert!(list_backups().unwrap().len() >= 3);
    }

    #[test]
    fn url_validation_blocks_credentials_and_private_destinations_without_network() {
        assert!(validated_http_url("https://user:secret@example.com/feed", true).is_err());
        assert!(validated_http_url("http://127.0.0.1/admin", false).is_err());
        assert!(validated_http_url("http://[::1]/admin", false).is_err());
        assert!(validated_http_url("https://example.com/feed", true).is_ok());
        assert!(validated_http_url("javascript:alert(1)", true).is_err());
    }

    fn market_fixture(symbol: &str) -> MarketAsset {
        MarketAsset {
            symbol: symbol.to_string(),
            name: symbol.to_string(),
            asset_type: "stock".to_string(),
            enabled: true,
            price: None,
            change_percent: None,
            open: None,
            high: None,
            low: None,
            volume: None,
            currency: "USD".to_string(),
            provider: String::new(),
            status: "pending".to_string(),
            data_quality: "cache".to_string(),
            error: None,
            last_updated: None,
            history: Vec::new(),
        }
    }

    #[test]
    fn yahoo_market_payload_is_parsed_without_inventing_prices() {
        let payload = r#"{
          "chart":{"result":[{
            "meta":{"currency":"USD","regularMarketPrice":101.5,
              "regularMarketChangePercent":1.25,"regularMarketDayHigh":103.0,
              "regularMarketDayLow":99.5,"regularMarketVolume":12345,
              "regularMarketTime":1700086400,"chartPreviousClose":100.25,
              "longName":"Fixture Incorporated"},
            "timestamp":[1700000000,1700086400],
            "indicators":{"quote":[{"open":[99.0,100.0],"high":[101.0,103.0],
              "low":[98.0,99.5],"close":[100.25,101.5],"volume":[10000,12345]}]}
          }],"error":null}
        }"#;
        let parsed = parse_yahoo_chart(payload, market_fixture("FIX")).unwrap();
        assert_eq!(parsed.price, Some(101.5));
        assert_eq!(parsed.change_percent, Some(1.25));
        assert_eq!(parsed.name, "Fixture Incorporated");
        assert_eq!(parsed.provider, "Yahoo Finance");
        assert_eq!(parsed.history.len(), 2);
        assert!(parse_yahoo_chart("{}", market_fixture("FIX")).is_err());
        assert!(normalized_market_symbol("AAPL").is_ok());
        assert!(normalized_market_symbol("BTC-USD").is_ok());
        assert!(normalized_market_symbol("AAPL&unsafe=true").is_err());
    }

    #[test]
    #[ignore = "consulta de red explícita"]
    fn yahoo_market_provider_returns_live_history() {
        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(12))
            .no_proxy()
            .user_agent("Mozilla/5.0 Appa market integration test")
            .build()
            .unwrap();
        let asset = fetch_yahoo_market(&client, market_fixture("AAPL")).unwrap();
        assert!(asset.price.is_some());
        assert!(asset.history.len() >= 5);
        assert_eq!(asset.status, "updated");
    }

    #[test]
    #[ignore = "consulta de red explícita"]
    fn public_job_connectors_return_actionable_results() {
        let _serial = DATA_DIR_TEST_LOCK.lock().unwrap();
        let _guard = isolated_data_dir();
        database::init_database().expect("isolated schema");
        let now = Utc::now().to_rfc3339();
        let search = JobSearch {
            id: "integration-search".to_string(),
            title: "software developer".to_string(),
            location: Some("Remote".to_string()),
            mode: "remoto".to_string(),
            level: "junior".to_string(),
            source: Some("test".to_string()),
            notes: None,
            created_at: now.clone(),
            updated_at: now,
        };
        let results = run_job_search_backend(search).expect("public job search");
        assert!(
            !results.is_empty(),
            "los dos conectores públicos devolvieron cero ofertas"
        );
        assert!(results.iter().all(|job| job
            .url
            .as_deref()
            .is_some_and(|url| url.starts_with("https://"))));
        assert!(results.iter().all(|job| job.status == "result"));
    }

    #[test]
    fn import_limit_and_python_resolution_do_not_execute_untrusted_files() {
        let root = std::env::current_dir()
            .unwrap()
            .join("target")
            .join(format!("appa-input-test-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&root).unwrap();

        let oversized = root.join("huge.txt");
        fs::File::create(&oversized)
            .unwrap()
            .set_len(25 * 1024 * 1024 + 1)
            .unwrap();
        assert!(import_document_from_path(oversized.to_string_lossy().to_string()).is_err());

        let fake_python = root.join(if cfg!(target_os = "windows") {
            "python.exe"
        } else {
            "python"
        });
        fs::write(&fake_python, b"not an interpreter").unwrap();
        let canonical_root = root.canonicalize().unwrap();
        assert!(trusted_python_path(&fake_python, Some(&canonical_root), None).is_none());

        let (kept, truncated) =
            drain_process_output(std::io::Cursor::new(vec![b'x'; 200_000]), 60_000).unwrap();
        assert_eq!(kept.len(), 60_000);
        assert!(truncated);

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn python_runner_drains_large_output_and_cleans_runtime_file() {
        if python_interpreters().is_empty() {
            return;
        }
        let _serial = DATA_DIR_TEST_LOCK.lock().unwrap();
        let guard = isolated_data_dir();
        database::init_database().unwrap();

        let result = run_python_code(PythonRunInput {
            exercise_id: None,
            code: "print('x' * 200000)".to_string(),
            timeout_seconds: Some(10),
            interpreter: None,
        })
        .expect("large output must not deadlock");
        assert!(!result.timed_out);
        assert!(result.stdout.contains("[Salida truncada por Appa]"));
        assert!(result.stdout.len() < 61_000);

        let timed = run_python_code(PythonRunInput {
            exercise_id: None,
            code: "import time\ntime.sleep(5)".to_string(),
            timeout_seconds: Some(1),
            interpreter: None,
        })
        .expect("timeout result");
        assert!(timed.timed_out);

        let runtime = guard.root.join("runtime");
        let remaining = fs::read_dir(runtime)
            .map(|entries| entries.filter_map(Result::ok).count())
            .unwrap_or(0);
        assert_eq!(remaining, 0);
    }

    #[test]
    fn activity_log_stays_bounded() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        database::init_connection(&conn).unwrap();
        let tx = conn.unchecked_transaction().unwrap();
        for index in 0..5_010 {
            tx.execute(
                "INSERT INTO activity_events
                 (id, category, title, severity, read, created_at)
                 VALUES (?1, 'test', 'event', 'info', 1, ?2)",
                params![
                    format!("event-{index:05}"),
                    format!("2026-01-01T00:{:02}:00Z", index % 60)
                ],
            )
            .unwrap();
        }
        tx.commit().unwrap();
        log_activity(&conn, "test", "newest", None, None, None, "info").unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM activity_events", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 5_000);
    }

    #[test]
    fn notification_center_expires_only_notifications_after_24_hours() {
        let _serial = DATA_DIR_TEST_LOCK.lock().unwrap();
        let _guard = isolated_data_dir();
        database::init_database().expect("isolated schema");
        let conn = database::open_connection().unwrap();
        log_activity(
            &conn,
            "notifications",
            "Aviso reciente",
            Some("Debe permanecer"),
            Some("notification"),
            None,
            "info",
        )
        .unwrap();
        let expired_at = (Utc::now() - ChronoDuration::hours(25)).to_rfc3339();
        conn.execute(
            "INSERT INTO activity_events
             (id, category, title, severity, read, created_at)
             VALUES ('expired-notification', 'notifications', 'Aviso vencido', 'info', 0, ?1),
                    ('old-activity', 'tasks', 'Actividad histórica', 'info', 0, ?1)",
            params![expired_at],
        )
        .unwrap();
        drop(conn);

        let notifications = get_recent_notifications().unwrap();
        assert_eq!(notifications.len(), 1);
        assert_eq!(notifications[0].title, "Aviso reciente");

        let conn = database::open_connection().unwrap();
        let expired_notifications: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM activity_events WHERE id = 'expired-notification'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let old_activity: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM activity_events WHERE id = 'old-activity'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(expired_notifications, 0);
        assert_eq!(old_activity, 1);
    }
}
