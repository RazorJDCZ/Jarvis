//! Fixed operations on the local organizer. Never accepts a URL from the renderer.
use serde_json::Value;

fn route(operation: &str, id: Option<&str>) -> Result<(&'static str, String), String> {
    let identifier = || -> Result<&str, String> {
        let value = id.ok_or("Falta el identificador")?;
        if value.is_empty()
            || value.len() > 160
            || !value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b':' || b == b'-' || b == b'.')
        {
            return Err("Identificador inválido".into());
        }
        Ok(value)
    };
    Ok(match operation {
        "today" => ("GET", "/today".into()),
        "overview" => ("GET", "/overview".into()),
        "codex_usage" => ("GET", "/codex-usage".into()),
        "changes" => ("GET", "/changes".into()),
        "pro_jobs" => ("GET", "/pro-jobs".into()),
        "delivery_prepare" => ("POST", "/delivery".into()),
        "delivery_approve" => ("POST", format!("/delivery/{}/approve", identifier()?)),
        "proposals" => {
            let offset = id
                .unwrap_or("0")
                .parse::<u32>()
                .map_err(|_| "Página inválida")?;
            if offset > 10_000 {
                return Err("Página inválida".into());
            }
            ("GET", format!("/proposals?offset={offset}&limit=6"))
        }
        "inbox_tasks" | "inbox_mail" => {
            let offset = id
                .unwrap_or("0")
                .parse::<u16>()
                .map_err(|_| "Página inválida")?;
            if offset > 500 {
                return Err("Página inválida".into());
            }
            let tab = if operation == "inbox_tasks" {
                "tasks"
            } else {
                "mail"
            };
            ("GET", format!("/inbox?tab={tab}&offset={offset}"))
        }
        "focus_mail" | "focus_calendar" => {
            let value = identifier()?;
            if value.len() != 32 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("Identificador de correo inválido".into());
            }
            let suffix = if operation == "focus_calendar" {
                "/calendar"
            } else {
                ""
            };
            ("POST", format!("/focus/mail/{value}{suffix}"))
        }
        "refresh" => ("POST", "/refresh".into()),
        "study" => ("POST", "/study".into()),
        "capture" => ("POST", "/captures".into()),
        "complete" => ("DELETE", format!("/captures/{}", identifier()?)),
        "publish" => ("POST", format!("/proposals/{}/publish", identifier()?)),
        "dismiss" => ("DELETE", format!("/proposals/{}", identifier()?)),
        "event_update" => ("PATCH", "/calendar/events".into()),
        "calendar_events" => ("GET", "/calendar/events".into()),
        "event_create" => ("POST", "/calendar/events".into()),
        "event_delete" => ("POST", "/calendar/events/delete".into()),
        "followups" => ("PUT", "/followups".into()),
        "finance" => ("POST", "/finance/query".into()),
        "finance_budget" => ("PUT", "/finance/budget".into()),
        "finance_profile" => ("PUT", "/finance/profile".into()),
        "finance_manual_create" => ("POST", "/finance/manual".into()),
        "finance_manual_update" => ("PUT", format!("/finance/manual/{}", identifier()?)),
        "finance_manual_delete" => ("POST", format!("/finance/manual/{}/delete", identifier()?)),
        "finance_update" => ("PATCH", format!("/finance/transactions/{}", identifier()?)),
        "reliability" => ("GET", "/reliability".into()),
        "reliability_settings" => ("PUT", "/reliability/settings".into()),
        "backup_verify" => ("POST", format!("/backups/{}/verify", identifier()?)),
        "backup" => ("POST", "/backups".into()),
        _ => return Err("Operación no permitida".into()),
    })
}

#[tauri::command]
pub async fn organizer_request(
    operation: String,
    id: Option<String>,
    payload: Option<Value>,
) -> Result<Value, String> {
    let (method, path) = route(&operation, id.as_deref())?;
    crate::mail::request_path(method, format!("/organizer{path}"), payload).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_fixed_operations_and_safe_identifiers() {
        assert!(route("today", None).is_ok());
        assert_eq!(route("overview", None).unwrap().1, "/overview");
        assert_eq!(
            route("codex_usage", None).unwrap(),
            ("GET", "/codex-usage".into())
        );
        assert_eq!(
            route("inbox_mail", Some("30")).unwrap().1,
            "/inbox?tab=mail&offset=30"
        );
        assert!(route("inbox_tasks", Some("0&tab=mail")).is_err());
        assert!(route("proposals", Some("10001")).is_err());
        assert!(route("focus_mail", Some("not-a-mail-id")).is_err());
        assert_eq!(route("event_update", None).unwrap().0, "PATCH");
        assert_eq!(route("calendar_events", None).unwrap().0, "GET");
        assert_eq!(route("event_create", None).unwrap().0, "POST");
        assert_eq!(route("event_delete", None).unwrap().0, "POST");
        assert_eq!(route("finance", None).unwrap().0, "POST");
        assert_eq!(route("finance_budget", None).unwrap().0, "PUT");
        assert_eq!(route("finance_manual_create", None).unwrap().0, "POST");
        assert_eq!(
            route("finance_manual_update", Some("manual:0123456789abcdef"))
                .unwrap()
                .0,
            "PUT"
        );
        assert_eq!(
            route("finance_manual_delete", Some("manual:0123456789abcdef"))
                .unwrap()
                .0,
            "POST"
        );
        assert_eq!(
            route("finance_update", Some("0123456789abcdef0123456789abcdef"))
                .unwrap()
                .0,
            "PATCH"
        );
        assert!(route("publish", Some("mail:123abc")).is_ok());
        assert!(route("publish", Some("../config")).is_err());
        assert!(route("restore", None).is_err());
        assert!(route("https://example.com", None).is_err());
    }
}
