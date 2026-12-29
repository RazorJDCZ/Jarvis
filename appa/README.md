# Appa

Appa es un asistente personal de escritorio para Windows construido con Tauri, Rust, SQLite, React, TypeScript, Tailwind CSS y Framer Motion.

La aplicación funciona con datos locales primero: abre rápido, conserva información en SQLite y consulta internet solo cuando el usuario actualiza un módulo externo como Noticias, Mercado o Radar de Empleos.

## Módulos

- Dashboard premium con widgets compactos, modo Personalizar, reordenamiento, tamaños y layout persistente.
- Cuota restante de Codex y fecha de renovación por ventana en el Dashboard, consultadas al servicio local de Jarvis. [Consumo de servicios](../docs/personal-organizer.md#consumo-de-servicios)
- Tareas y recordatorios con CRUD real en SQLite.
- Focus Mode integrado con sesiones, pausa, detener, completar e historial local.
- Monitor del PC con CPU, RAM, disco, red, procesos y temperatura cuando el equipo la expone.
- Noticias IA y tecnología desde fuentes RSS reales, con caché local, favoritos y leídas/no leídas.
- Mercado financiero con watchlist tecnológica, ETFs, oro, divisas y cripto, cotizaciones desde Yahoo Finance e historial local por activo.
- Radar de Empleos con búsquedas guardadas, conectores públicos, búsquedas externas y seguimiento de guardados, aplicados y descartados.
- Appa AI local con Ollama, historial en SQLite, detección de tareas, guardado de planes y plantillas si Ollama no está activo.
- Python Runner para ejecutar ejercicios/scripts locales con stdout, stderr, timeout y resultados guardados.
- Configuración organizada por secciones.
- Integración local autenticada con Jarvis para tareas, proyectos, agenda,
  inbox y Focus, usando Appa como fuente única de productividad.
- Módulo Finanzas conectado a Jarvis con gastos del mes, presupuestos, proyección,
  metas de ahorro, tendencias, recurrencias, alertas y corrección de movimientos.
  Appa no copia los correos ni almacena credenciales bancarias.

## Stack

- Frontend: React + TypeScript + Vite + Tailwind CSS + Framer Motion
- Desktop: Tauri 2
- Backend local: Rust
- Base de datos: SQLite con `rusqlite`
- Métricas del sistema: `sysinfo`
- IA local: Ollama
- Ejecución Python: proceso local lanzado desde Rust con timeout

## Datos locales

SQLite se guarda en:

```text
%LOCALAPPDATA%\Appa\appa.db
```

Tablas principales:

- `tasks`
- `reminders`
- `focus_sessions`
- `dashboard_layout`
- `app_settings`
- `news_sources`
- `news_articles`
- `market_assets`
- `market_prices`
- `market_history`
- `job_searches`
- `job_listings`
- `ai_conversations`
- `ai_messages`
- `ai_generated_plans`
- `python_exercises`
- `python_execution_results`

La inicialización es idempotente. Si detecta una tabla antigua de tareas, migra los datos compatibles al esquema nuevo.

## Integración con Jarvis

Al iniciar, Appa publica un puente autenticado solo en `127.0.0.1`. Jarvis
descubre la configuración privada en `%LOCALAPPDATA%\Appa\jarvis-bridge.json`;
no hace falta copiar tokens ni exponer puertos a la red. Consulta el contrato y
las garantías de seguridad en
[`docs/arquitectura/INTEGRACION_JARVIS.md`](docs/arquitectura/INTEGRACION_JARVIS.md).
El mismo puente permite que Jarvis entregue avisos nativos de Windows mediante
Appa, con reintentos e idempotencia, sin exponerlo a la red local.

## Desarrollo

Para compilar en Windows, instala Node.js LTS, Rust con la cadena MSVC,
Microsoft C++ Build Tools y WebView2. Abre PowerShell en la carpeta de Appa
y comprueba que Node.js, npm y cargo est?n disponibles.

Instalar dependencias:

```powershell
npm ci
```

Frontend:

```powershell
npm run dev
```

Desktop:

```powershell
npm run tauri:dev
```

Build Windows:

```powershell
npm run tauri:build
```

Salidas esperadas:

```text
src-tauri\target\release\appa.exe
src-tauri\target\release\bundle\nsis\
src-tauri\target\release\bundle\msi\
```

## Ollama

Appa no necesita OpenAI API para abrir. Para activar Appa AI local:

```powershell
ollama pull gemma3:4b
ollama serve
```

En Configuración > Appa AI local:

- Endpoint: `http://localhost:11434`
- Modelo: el nombre exacto instalado, por ejemplo `gemma3:4b`

Si Ollama no está activo, Appa mantiene el historial local y ofrece plantillas de prompts listas para copiar.

## Python Runner

Python Runner no ejecuta nada al abrir. Solo corre código cuando se presiona Ejecutar.

Seguridad aplicada:

- Proceso separado desde Rust/Tauri.
- `stdin` cerrado.
- Timeout obligatorio de 1 a 20 segundos.
- Captura de `stdout`, `stderr`, código de salida y duración.
- Resultados persistidos en SQLite.

## Fuentes externas

Noticias usa RSS reales. Mercado usa Yahoo Finance para símbolos soportados y conserva el último dato válido si el proveedor no responde; una cotización puede ser en tiempo real o diferida según el mercado. Empleos usa conectores públicos como Remotive y Arbeitnow cuando responden, y abre búsquedas externas para LinkedIn, Indeed, RemoteOK, Remotive, Wellfound y Google Jobs.

Appa no inventa precios, noticias ni empleos. Si una fuente falla, conserva los datos guardados y muestra un estado claro.
