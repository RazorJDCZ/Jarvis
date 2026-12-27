# Plan de pruebas

## Scripts

- `npm run format`: revision ligera de formato y archivos problematicos.
- `npm run lint`: typecheck estricto.
- `npm run typecheck`: TypeScript sin emitir.
- `npm run test`: smoke tests locales.
- `npm run build`: build frontend.
- `npm run check:all`: cadena completa frontend.

## Pruebas manuales prioritarias

- App abre sin pantalla blanca.
- SQLite conserva tareas.
- Crear, editar, completar y eliminar tarea.
- Crear proyecto y asociar tarea a proyecto.
- Crear evento manual en Agenda.
- Ver evento local en Centro de actividad.
- Cerrar ventana y restaurar desde tray.
- Intentar abrir una segunda instancia y verificar que enfoca la ventana existente.
- Privacidad bloquea noticias, mercado y empleos remotos.
- Dashboard carga solo cache local.
- Mercado declara proveedor y cache.
- Noticias funcionan offline desde cache.
- Empleo guardado aparece en dashboard.
- AI no inventa estado de conexion.
- Python ejecuta codigo confiable con timeout.

## Pruebas pendientes de infraestructura

- `cargo fmt --check`.
- `cargo clippy --all-targets --all-features -- -D warnings`.
- `cargo test`.
- `npm run tauri:dev`.
- `npm run tauri:build`.

Estas pruebas requieren que Node/npm/Rust esten disponibles en PATH.
