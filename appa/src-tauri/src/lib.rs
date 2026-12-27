mod commands;
mod database;
mod jarvis_bridge;
mod mail;
mod organizer;
mod system_metrics;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            match database::init_database() {
                Ok(()) => {
                    if let Err(error) = jarvis_bridge::start(app.handle().clone()) {
                        eprintln!("No se pudo iniciar el puente local de Jarvis: {error}");
                    }
                }
                Err(error) => {
                    eprintln!("No se pudo inicializar SQLite: {error}");
                }
            }
            let show = MenuItem::with_id(app, "show", "Mostrar Appa", true, None::<&str>)?;
            let capture = MenuItem::with_id(app, "capture", "Quick Capture", true, None::<&str>)?;
            let task = MenuItem::with_id(app, "task", "Nueva tarea", true, None::<&str>)?;
            let focus = MenuItem::with_id(app, "focus", "Iniciar Focus", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &capture, &task, &focus, &quit])?;
            let icon = app.default_window_icon().cloned();
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "capture" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                            let _ = app.emit("appa-quick-capture", ());
                        }
                    }
                    "task" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                            let _ = app.emit("appa-route", "tasks");
                        }
                    }
                    "focus" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                            let _ = app.emit("appa-route", "focus");
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                });
            if let Some(icon) = icon {
                tray = tray.icon(icon);
            }
            tray.build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            jarvis_bridge::take_jarvis_record,
            commands::jarvis_record,
            mail::mail_request,
            organizer::organizer_request,
            commands::get_tasks,
            commands::create_task,
            commands::update_task,
            commands::delete_task,
            commands::toggle_task,
            commands::get_focus_sessions,
            commands::start_focus_session,
            commands::update_focus_session,
            commands::get_app_settings,
            commands::save_app_setting,
            commands::reset_local_data,
            commands::create_manual_backup,
            commands::list_backups,
            commands::export_all_data_json,
            commands::export_tasks_csv,
            commands::export_jobs_csv,
            commands::get_service_health,
            commands::open_external_url,
            commands::notify_appa,
            commands::send_native_notification,
            commands::check_due_reminders,
            commands::snooze_task_reminder,
            commands::refresh_news_backend,
            commands::refresh_market_prices_backend,
            commands::universal_search,
            commands::get_documents,
            commands::save_document,
            commands::delete_document,
            commands::import_document_from_path,
            commands::get_automations,
            commands::save_automation,
            commands::delete_automation,
            commands::get_inbox_items,
            commands::create_inbox_item,
            commands::archive_inbox_item,
            commands::delete_inbox_item,
            commands::get_activity_events,
            commands::get_recent_notifications,
            commands::mark_activity_event_read,
            commands::mark_all_activity_read,
            commands::get_projects,
            commands::save_project,
            commands::delete_project,
            commands::get_calendar_events,
            commands::save_calendar_event,
            commands::get_dashboard_layout,
            commands::save_dashboard_layout,
            commands::restore_dashboard_layout,
            commands::fetch_url,
            commands::get_news_sources,
            commands::save_news_sources,
            commands::get_cached_news_articles,
            commands::save_news_articles,
            commands::update_news_article_state,
            commands::get_market_assets,
            commands::save_market_asset,
            commands::save_market_prices,
            commands::delete_market_asset,
            commands::get_job_searches,
            commands::create_job_search,
            commands::delete_job_search,
            commands::get_job_listings,
            commands::upsert_job_listing,
            commands::update_job_status,
            commands::run_job_search_backend,
            commands::get_ai_conversations,
            commands::create_ai_conversation,
            commands::get_ai_messages,
            commands::save_ai_message,
            commands::clear_ai_history,
            commands::save_ai_plan,
            commands::get_python_exercises,
            commands::save_python_exercise,
            commands::get_python_results,
            commands::detect_python_interpreters,
            commands::delete_python_exercise,
            commands::duplicate_python_exercise,
            commands::run_python_code,
            jarvis_bridge::get_jarvis_bridge_status,
            system_metrics::get_system_metrics
        ])
        .run(tauri::generate_context!())
        .expect("failed to run Appa");
}
