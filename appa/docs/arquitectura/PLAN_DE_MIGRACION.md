# Plan de migracion

## Fase 0 completada parcialmente

- Backup del proyecto.
- Backup de DB.
- Auditoria inicial.
- Identificacion de rutas SQLite.
- Scripts de calidad base.

## Fase 1

- Dividir `src/services/appa.ts` en dominios manteniendo barrel compatible.
- Crear privacy guard central.
- Crear query keys y capa de invalidacion.
- Extraer tipos compartidos.
- Crear migracion versionada para Inbox, proyectos, actividad y backups.

## Fase 2

- Command Palette.
- Quick Capture.
- Inbox local persistente.
- Ajustes reactivos.

Estado actual: Command Palette, Quick Capture e Inbox persistente ya existen.

## Fase 3

- Scheduler de recordatorios.
- Focus robusto por timestamps.
- Centro de actividad.

Estado actual: Focus ya guarda `planned_end_at`, `paused_at` y evita multiples sesiones activas; Centro de actividad existe para eventos locales. Falta scheduler nativo de notificaciones.

## Fase 3.5

- Proyectos personales ligeros.
- Agenda local con eventos manuales, tareas, recordatorios y fechas objetivo.
- Tray basico y single instance.

Estado actual: implementado.

## Fase 4

- Backend RSS/mercado/empleos.
- Reemplazo de `fetch_url` generico por clientes allowlisted.

## Fase 5

- AI streaming, conversaciones avanzadas y acciones confirmables.
- Documentos/PDF.
- Python cancelable.

## Reglas de migracion

- No borrar tablas.
- Crear backup antes de cada cambio de esquema.
- Usar `ALTER TABLE ADD COLUMN` o tablas nuevas.
- Mantener seeds con `INSERT OR IGNORE`.
- Documentar cada migracion.
