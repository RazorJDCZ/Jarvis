# Arquitectura objetivo

## Principios

- Local-first, datos del usuario bajo su control.
- UI reactiva y rapida, con shell inmediato.
- Servicios por dominio.
- SQLite con migraciones versionadas no destructivas.
- Red controlada por privacy guard y allowlists.
- AI local mediante Ollama, extensible a proveedores futuros.
- Funciones honestas: sin mocks presentados como datos reales.

## Frontend objetivo

```text
src/
  app/
    providers/
    stores/
    routes.tsx
    App.tsx
  components/
    ui/
    layout/
    feedback/
    charts/
    forms/
  features/
    dashboard/
    inbox/
    tasks/
    projects/
    calendar/
    focus/
    system/
    news/
    market/
    jobs/
    ai/
    documents/
    python/
    automations/
    notifications/
    search/
    settings/
  services/
    domains/
    tauri/
    privacy/
  lib/
    errors/
    dates/
    formatting/
  types/
```

## Backend objetivo

```text
src-tauri/src/
  commands/
    tasks.rs
    reminders.rs
    focus.rs
    dashboard.rs
    system.rs
    news.rs
    market.rs
    jobs.rs
    ai.rs
    documents.rs
    python.rs
    settings.rs
    backup.rs
    search.rs
  database/
    connection.rs
    migrations/
    repositories/
    models/
  services/
    http_client.rs
    scheduler.rs
    system_monitor.rs
    python_runner.rs
    ollama/
  errors/
  state/
```

## Estrategia de compatibilidad

Durante la migracion, los comandos Tauri existentes se mantienen para no romper frontend. La extraccion se hace por debajo, moviendo implementacion a repositorios y servicios. Cuando un dominio este estable, se limpia el comando monolitico.
