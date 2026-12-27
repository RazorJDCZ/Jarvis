# Appa como subsistema de Jarvis

Appa es la fuente local de verdad para productividad. Jarvis puede consultar y
crear tareas, proyectos, eventos, capturas de inbox y sesiones Focus mediante un
puente HTTP local. El puente no reemplaza SQLite ni mantiene una copia paralela.

## Seguridad y ciclo de vida

- Escucha exclusivamente en `127.0.0.1:47651`; nunca en `0.0.0.0` ni en la IP de
  Tailscale.
- Exige `Authorization: Bearer <token>` en todos los endpoints, incluido health.
- No habilita CORS, no sigue redirects y no sirve archivos.
- Limita cabeceras a 16 KiB, cuerpos a 64 KiB, listas a 500 elementos y ocho
  conexiones simultáneas.
- Rechaza rutas relativas, campos JSON desconocidos, controles invisibles e IDs
  fuera del formato permitido.
- Sigue vivo cuando la ventana de Appa se oculta en el tray y termina al salir de
  Appa.
- Las mutaciones emiten `appa-data-changed` con `{resource, operation, id}` para
  que la interfaz actualice la vista sin exponer contenido ni credenciales.
- No existen endpoints de borrado, terminal, archivos o Python.

Al primer inicio se genera atómicamente:

```text
%LOCALAPPDATA%\Appa\jarvis-bridge.json
```

El archivo contiene:

```json
{
  "schema_version": 1,
  "enabled": true,
  "host": "127.0.0.1",
  "port": 47651,
  "base_url": "http://127.0.0.1:47651/v1",
  "token": "credencial opaca de 64 caracteres",
  "api_version": "v1",
  "generated_at": "fecha ISO 8601"
}
```

El token nunca se registra en logs ni se devuelve por IPC. Jarvis descubre este
descriptor dentro de la cuenta local de Windows.

## Contrato v1

Todas las llamadas usan bearer token. Los errores tienen la forma
`{"error":{"code":"...","message":"..."}}`.

### Estado y capacidades

- `GET /v1/health`
- `GET /v1/capabilities`

Capacidades: `tasks.read/write`, `projects.read/write`, `calendar.read/write`,
`agenda.read`, `inbox.read/write`, `focus.read/write`, `context.read` y
`notifications.write`.

### Contexto personal unificado

- `GET /v1/context`

Entrega una vista acotada de tareas abiertas, proyectos activos, eventos pendientes, inbox y la
sesión focus activa. Jarvis usa esta lectura para `appa.briefing` y WorldState; Appa continúa siendo
la única fuente de verdad y el endpoint no modifica datos.

### Tareas

- `GET /v1/tasks?include_completed=false&limit=200`
- `POST /v1/tasks`
- `PATCH /v1/tasks/{id}`

Creación:

```json
{
  "title": "Entregar proyecto",
  "notes": "Revisar la presentación",
  "due": "2026-08-12",
  "reminder_at": "2026-08-12T20:30:00-05:00",
  "project_id": null,
  "priority": "alta",
  "category": "universidad"
}
```

El PATCH admite exclusivamente `{"completed": true}` o `false`.

### Proyectos, calendario, agenda e inbox

- `GET|POST /v1/projects`
- `GET|POST /v1/calendar/events`
- `GET /v1/agenda`
- `GET|POST /v1/inbox`

Proyecto:

```json
{
  "name": "Jarvis + Appa",
  "description": "Integración local",
  "status": "active",
  "target_date": "2026-09-01"
}
```

Evento:

```json
{
  "title": "Reunión de proyecto",
  "description": "Revisar avances",
  "start_at": "2026-08-15T10:00:00-05:00",
  "end_at": "2026-08-15T11:00:00-05:00"
}
```

Inbox acepta `{"text":"idea o captura multilinea"}` y la registra con origen
`jarvis`.

### Focus

- `GET /v1/focus?limit=100`
- `POST /v1/focus`

```json
{
  "task_id": null,
  "task_title": "Estudiar sistemas operativos",
  "duration_minutes": 25
}
```

La duración permitida es de 5 a 180 minutos. Iniciar una sesión detiene la
anterior mediante una transacción. No se expone detener/finalizar por HTTP en v1.

### Avisos nativos

- `POST /v1/notifications`

```json
{
  "title": "Jarvis",
  "body": "Tienes un recordatorio para revisar."
}
```

Jarvis utiliza este endpoint para entregar en Windows los avisos de agenda,
seguimiento de correo, capturas y resumen diario. Título y cuerpo tienen límites
estrictos, los campos desconocidos se rechazan y cada solicitud usa una clave de
idempotencia persistente para no mostrar duplicados tras un reintento. El resumen
diario se anuncia con texto genérico; los detalles permanecen en Jarvis/Appa.

## Idempotencia

Los POST admiten `Idempotency-Key` (8 a 128 caracteres). Repetir la misma clave
con el mismo cuerpo devuelve la respuesta original; reutilizarla con una
operación o cuerpo diferente devuelve HTTP 409. Las respuestas se conservan 30
días y nunca incluyen el bearer token.

## SQLite y recuperación

- SQLite usa WAL, `foreign_keys`, `synchronous=NORMAL` y busy timeout de cuatro
  segundos para coexistencia fluida entre Appa y el puente.
- Los cambios de esquema son aditivos e idempotentes.
- Los backups usan `VACUUM INTO` y `PRAGMA integrity_check`, por lo que incluyen
  páginas que aún estaban en WAL.
- Un reset crea y verifica un backup antes de comenzar; luego elimina datos
  operativos dentro de una sola transacción. Conserva configuración y catálogos
  base.
- Recordatorios vencidos se reclaman transaccionalmente antes de notificarse. Un
  snooze vuelve a activarlos sin generar avisos por minuto.

## Pruebas aisladas

`APPA_DATA_DIR` permite apuntar Appa a otro almacén solo cuando contiene una ruta
absoluta sin `.` ni `..`. La suite lo usa con una carpeta temporal dentro de
`src-tauri/target`; nunca abre `%LOCALAPPDATA%\Appa\appa.db`.

```powershell
$env:APPA_DATA_DIR = 'D:\ruta\absoluta\para-prueba'
cargo test --lib -- --test-threads=1
```

No se debe configurar esta variable en el acceso normal de Appa.
