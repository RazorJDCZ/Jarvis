# Auditoria funcional de Appa

## Funciones conservadas actuales

- Dashboard con widgets configurables.
- Tareas con prioridad, categoria, fechas y recordatorio guardado.
- Focus Mode con sesiones y relacion opcional a tarea.
- Monitor del PC.
- Noticias RSS con cache local.
- Mercado con watchlist y cache local.
- Radar de empleos con busquedas y guardados.
- Appa AI sobre Ollama.
- Python Runner con ejercicios e historial.
- Ajustes.
- Persistencia SQLite.

## Funciones parciales

- Recordatorios: se guarda `reminderAt`, pero no existe scheduler ni notificacion nativa.
- Privacidad: existe ajuste visual, pero necesita guard central y bloqueo real de red.
- AI: guarda conversaciones y mensajes, pero no hay streaming ni acciones confirmables.
- Documentos/PDF/imagenes: no hay centro de documentos real.
- Mercado: usa Stooq y no debe presentarse como tiempo real.
- Empleos: existen conectores simples y persistencia de listados, pero falta pipeline completo y perfil laboral.
- Focus: necesita timestamps robustos para sobrevivir cierre/reapertura sin depender del intervalo React.
- Python: requiere cancelacion y control de procesos.

## Funciones faltantes prioritarias

- Command Palette.
- Quick Capture e Inbox: implementado con persistencia SQLite.
- Proyectos y agenda: implementado en version local ligera con persistencia SQLite.
- Centro de actividad: implementado para eventos locales y recordatorios vencidos.
- Backups/exportacion/importacion desde UI.
- Diagnostico de servicios.
- Tray y single instance: single instance implementado; tray basico implementado con mostrar/salir y cierre a bandeja.
- Autostart opcional.

## Criterio de avance

La transformacion debe conservar la app operativa en cada fase. Las mejoras grandes se implementaran con migraciones no destructivas y compatibilidad temporal con los nombres de comandos actuales.
