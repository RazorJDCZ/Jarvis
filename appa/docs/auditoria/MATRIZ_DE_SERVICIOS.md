# Matriz de servicios

| Servicio | Responsabilidad | Archivos actuales | Estado | Fuente de datos | Persistencia | Dependencias externas | Riesgos | Correccion propuesta | Prueba necesaria |
|---|---|---|---|---|---|---|---|---|---|
| Settings | Preferencias locales | `src/services/appa.ts`, `commands/mod.rs`, `database/mod.rs` | Parcial | SQLite | `app_settings` | Ninguna | No reactivo global | Store compartido y eventos | Cambiar privacidad/compacto sin reiniciar |
| Tasks | CRUD de tareas | `TasksPage.tsx`, `appa.ts`, `commands/mod.rs` | Funcional parcial | SQLite | `tasks` | Ninguna | Recordatorios sin scheduler | Subtareas, recurrencia, invalidacion | Crear, editar, completar, eliminar |
| Reminders | Avisos de tareas | `tasks`, `reminders` schema, `ActivityPage.tsx` | Parcial | SQLite | `reminders`, `tasks.reminder_at` | Notificaciones Windows pendiente | In-app, no nativo todavia | Scheduler Rust + plugin notification | Recordatorio vence y no duplica |
| Focus | Sesiones de concentracion | `useFocusSession.ts`, `FocusPage.tsx` | Parcial mejorado | SQLite + timestamps | `focus_sessions` | Ninguna | Falta notificacion/sonido al finalizar | Completar scheduler y estadisticas | Cerrar y reabrir conserva estado |
| Dashboard | Vista central | `DashboardPage.tsx` | Funcional parcial | SQLite + cache local | `dashboard_layout` | Sistema local | Errores silenciados | Query layer e invalidacion | Refleja cambios de tareas/mercado |
| System | Metricas PC | `system_metrics.rs`, `usePremiumSystemMetrics.ts` | Parcial | Sistema operativo | No | `sysinfo` | Refrescos pesados | Estado Rust reutilizable | CPU/RAM sin consumo excesivo |
| News | RSS y cache | `newsApi`, `NewsPage.tsx` | Parcial | RSS | `news_sources`, `news_articles` | RSS remoto | Parsing frontend, red sin guard | Parser Rust, cache, ETag | Offline muestra cache |
| Market | Watchlist | `marketApi`, `MarketPage.tsx` | Parcial | Stooq | `market_assets`, `market_prices`, `market_history` | Stooq | Puede parecer tiempo real | Provider interface y etiquetas | No refrescar si privacidad activa |
| Jobs | Radar laboral | `jobsApi`, `JobsPage.tsx` | Parcial | Remotive, Arbeitnow, links externos | `job_searches`, `job_listings` | APIs publicas | Busqueda debil y sin perfil | Providers + pipeline + perfil | Guardar, aplicar, descartar |
| Appa AI | Chat local Ollama | `aiApi`, `AiPage.tsx` | Parcial | Ollama | `ai_conversations`, `ai_messages`, `ai_generated_plans` | Ollama local | Sin streaming, sin acciones confirmables | Streaming y herramientas tipadas | Mensaje, historial, accion preview |
| Documents | PDFs, imagenes, deberes | No existe | No implementado | Archivos locales | Pendiente | OCR opcional | Funcion inexistente | Centro de documentos | TXT/PDF texto guardado |
| Python | Ejercicios/scripts | `pythonApi`, `PythonPage.tsx`, `run_python_code` | Parcial | Python local | `python_exercises`, `python_execution_results` | Python | Sin cancelacion | Runner Rust controlado | Timeout y limpieza temporal |
| Projects | Proyectos personales | `ProjectsPage.tsx`, comandos Tauri | Funcional inicial | SQLite | `projects`, `tasks.project_id` | Ninguna | Falta notas/documentos/focus por proyecto | Expandir integraciones | Crear, archivar y asociar tareas |
| Calendar | Agenda local | `CalendarPage.tsx`, comandos Tauri | Funcional inicial | SQLite + tareas/proyectos | `calendar_events` | Ninguna | Falta ICS y drag/drop | Import/export ICS | Evento manual y tarea con fecha aparecen |
| Activity | Centro de actividad | `ActivityPage.tsx`, comandos Tauri | Funcional inicial | SQLite + tareas | `activity_events` | Ninguna | Falta reglas/silencios/notificaciones nativas | Motor de reglas | Marcar leido y ver recordatorios |
| Backup | Copias y exportacion | No existe en UI | No implementado | SQLite + archivos | Pendiente | FS local | Sin restauracion | Comandos backup/export/import | Backup manual verificable |
| Search | Busqueda universal | No existe | No implementado | SQLite | Pendiente FTS | Ninguna | Informacion dispersa | FTS y acciones rapidas | Buscar tarea/noticia/empleo |
| Diagnostics | Estado de Appa | No existe | No implementado | Servicios internos | Logs | Servicios varios | Sin visibilidad | Health checks | Ver SQLite/Ollama/Python |
