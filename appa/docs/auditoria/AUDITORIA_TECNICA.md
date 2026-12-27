# Auditoria tecnica de Appa

Fecha: 2026-06-16

## Baseline

- Proyecto actual: React, TypeScript, Vite, Tailwind, Framer Motion, Tauri 2, Rust, SQLite.
- Respaldo del proyecto creado en `backups/project-backup-20260616-230153.zip`.
- Base SQLite localizada en `%LOCALAPPDATA%\Appa\appa.db`.
- Backups de DB creados en `backups/db/Appa-appa-20260616-230210.db` y `backups/db/appa-appa-20260616-230210.db`.
- No hay repositorio Git activo en esta carpeta.
- `npm`, `node`, `cargo` y `rustc` no estan disponibles desde esta terminal en el PATH actual, por lo que los builds no pudieron ejecutarse en esta fase.

## Hallazgos principales

- `src/services/appa.ts` concentra configuracion, tareas, focus, dashboard, sistema, noticias, mercado, empleos, AI y Python.
- `src-tauri/src/commands/mod.rs` concentra comandos y modelos de muchos dominios en un archivo de mas de mil lineas.
- `src-tauri/src/database/mod.rs` define esquema, migraciones parciales, seeds y conexion en un unico modulo.
- RSS, mercado y empleos consultan internet desde frontend mediante `fetchText`.
- Existe un comando Tauri generico `fetch_url` que permite descargar cualquier URL HTTP/HTTPS.
- El modo privacidad es principalmente visual si cada servicio no lo respeta.
- `Focus Mode` persiste sesiones, pero el conteo vivo depende del intervalo del frontend.
- `System metrics` consulta Rust, pero requiere optimizacion para evitar refrescos pesados.
- Python Runner existe con timeout basico, pero no tiene cancelacion manual ni control completo de arbol de procesos.
- No hay scripts de lint, format, typecheck, test ni check integral.
- No hay pruebas automatizadas.
- No hay single instance, tray, autostart ni notificaciones nativas configuradas.

## Riesgos

- Riesgo alto de regresion si se divide todo el backend sin pruebas.
- Riesgo medio de perdida de datos si se modifican tablas sin backup y migraciones versionadas.
- Riesgo alto de seguridad por `fetch_url` generico.
- Riesgo de UX por errores silenciados con `.catch(() => undefined)`.
- Riesgo de rendimiento por consultas externas y polling sin guard central.

## Correcciones iniciales recomendadas

- Introducir scripts de calidad y smoke tests.
- Crear guard central de privacidad para consultas externas.
- Mantener API publica actual y dividir internamente por dominios de forma incremental.
- Extraer comandos Rust por dominio en fases, empezando por tipos y repositorios.
- Agregar migraciones versionadas no destructivas antes de nuevas tablas.
- Reemplazar `fetch_url` generico por clientes backend con allowlist.
