//! Typed, loopback-only access to Jarvis's mail cache. OAuth tokens never enter Appa.
use serde_json::Value;
use std::io::Read;
use std::sync::OnceLock;
use std::time::Duration;

static JARVIS_CLIENT: OnceLock<Result<reqwest::blocking::Client, reqwest::Error>> = OnceLock::new();

fn route(operation: &str, id: Option<&str>) -> Result<(&'static str, String), String> {
    let identifier = || -> Result<&str, String> {
        let value = id.ok_or("Falta el identificador del correo")?;
        if value.len() != 32 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Identificador de correo inválido".into());
        }
        Ok(value)
    };
    Ok(match operation {
        "status" => ("GET", "/status".into()),
        "list" => ("GET", "/items?include_resolved=true".into()),
        "detail" => ("GET", format!("/items/{}", identifier()?)),
        "search" => ("POST", "/search".into()),
        "sync" => ("POST", "/sync".into()),
        "update" => ("PATCH", format!("/items/{}", identifier()?)),
        "task" => ("POST", format!("/items/{}/task", identifier()?)),
        "draft" => ("POST", format!("/items/{}/draft", identifier()?)),
        "reply_authorize" => ("POST", format!("/items/{}/reply/authorize", identifier()?)),
        "reply_send" => ("POST", format!("/items/{}/reply/send", identifier()?)),
        _ => return Err("Operación de correo no permitida".into()),
    })
}

#[tauri::command]
pub async fn mail_request(
    operation: String,
    id: Option<String>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let (method, path) = route(&operation, id.as_deref())?;
    request_path(method, format!("/mail{path}"), payload).await
}

pub async fn request_path(
    method: &'static str,
    path: String,
    payload: Option<Value>,
) -> Result<Value, String> {
    let body =
        serde_json::to_vec(&payload.unwrap_or(Value::Null)).map_err(|_| "Datos inválidos")?;
    if body.len() > 16 * 1024 {
        return Err("Solicitud demasiado grande".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let client = JARVIS_CLIENT
            .get_or_init(|| {
                reqwest::blocking::Client::builder()
                    .no_proxy()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(Duration::from_secs(60))
                    .connect_timeout(Duration::from_secs(3))
                    .build()
            })
            .as_ref()
            .map_err(|_| "No se pudo iniciar la conexión local")?;
        let request = client.request(
            reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "Método inválido")?,
            format!("http://127.0.0.1:8765/api{path}"),
        );
        let request = if method == "GET" {
            request
        } else {
            request
                .header("Content-Type", "application/json")
                .body(body)
        };
        let response = request
            .send()
            .map_err(|_| "Abre Jarvis en esta computadora para consultar Correos Pendientes")?;
        let success = response.status().is_success();
        let mut bytes = Vec::new();
        response
            .take(4 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "No se pudo leer la respuesta de Jarvis")?;
        if bytes.len() > 4 * 1024 * 1024 {
            return Err("La respuesta de Jarvis es demasiado grande".into());
        }
        let value: Value =
            serde_json::from_slice(&bytes).map_err(|_| "Respuesta local inválida")?;
        if !success {
            return Err(value
                .get("detail")
                .and_then(Value::as_str)
                .unwrap_or("Jarvis no pudo completar la operación")
                .to_string());
        }
        Ok(value)
    })
    .await
    .map_err(|_| "La operación de correo se interrumpió".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_routes_reject_urls_traversal_and_unknown_operations() {
        assert!(route("https://evil.test", None).is_err());
        assert!(route("update", Some("../../config")).is_err());
        assert!(route("send", Some("0123456789abcdef0123456789abcdef")).is_err());
        assert_eq!(
            route("reply_send", Some("0123456789abcdef0123456789abcdef"))
                .unwrap()
                .0,
            "POST"
        );
        assert_eq!(route("list", None).unwrap().0, "GET");
        assert!(route("detail", Some("../secrets")).is_err());
        assert_eq!(
            route("task", Some("0123456789abcdef0123456789abcdef"))
                .unwrap()
                .0,
            "POST"
        );
    }
}
