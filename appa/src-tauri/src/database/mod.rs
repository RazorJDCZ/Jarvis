use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::{Component, PathBuf};
use std::time::Duration;

pub fn data_dir() -> Result<PathBuf, String> {
    let mut base = if let Some(value) = std::env::var_os("APPA_DATA_DIR") {
        let configured = PathBuf::from(value);
        if !configured.is_absolute()
            || configured
                .components()
                .any(|part| matches!(part, Component::ParentDir | Component::CurDir))
        {
            return Err(
                "APPA_DATA_DIR debe ser una ruta absoluta sin segmentos relativos.".to_string(),
            );
        }
        configured
    } else {
        let mut default = dirs::data_local_dir().ok_or("No se pudo resolver AppData local")?;
        default.push("Appa");
        default
    };
    fs::create_dir_all(&base).map_err(|error| error.to_string())?;
    base = base.canonicalize().map_err(|error| error.to_string())?;
    Ok(base)
}

pub fn db_path() -> Result<PathBuf, String> {
    let mut base = data_dir()?;
    base.push("appa.db");
    Ok(base)
}

pub fn open_connection() -> Result<Connection, String> {
    let conn = Connection::open(db_path()?).map_err(|error| error.to_string())?;
    conn.busy_timeout(Duration::from_secs(4))
        .map_err(|error| error.to_string())?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;")
        .map_err(|error| error.to_string())?;
    Ok(conn)
}

fn table_exists(conn: &Connection, table: &str) -> Result<bool, String> {
    conn.query_row(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1 LIMIT 1",
        params![table],
        |_| Ok(()),
    )
    .optional()
    .map(|value| value.is_some())
    .map_err(|error| error.to_string())
}

fn table_has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(|error| error.to_string())?;
    let columns = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<String>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(columns.iter().any(|item| item == column))
}

fn foreign_key_targets(conn: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA foreign_key_list({table})"))
        .map_err(|error| error.to_string())?;
    let targets = stmt
        .query_map([], |row| row.get::<_, String>(2))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(targets)
}

fn migrate_legacy_tasks(conn: &Connection) -> Result<(), String> {
    if table_exists(conn, "tasks")? && !table_has_column(conn, "tasks", "description")? {
        conn.execute_batch(
            "
            ALTER TABLE tasks RENAME TO legacy_tasks_before_appa_2;
            CREATE TABLE tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT,
                due_date TEXT,
                reminder_at TEXT,
                priority TEXT NOT NULL DEFAULT 'media',
                category TEXT NOT NULL DEFAULT 'personal',
                completed INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT OR IGNORE INTO tasks
                (id, title, description, due_date, reminder_at, priority, category, completed, created_at, updated_at)
            SELECT
                lower(hex(randomblob(16))),
                title,
                notes,
                due_at,
                NULL,
                CASE lower(priority)
                    WHEN 'alta' THEN 'alta'
                    WHEN 'baja' THEN 'baja'
                    ELSE 'media'
                END,
                'personal',
                COALESCE(done, 0),
                created_at,
                created_at
            FROM legacy_tasks_before_appa_2;
            ",
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn migrate_legacy_job_searches(conn: &Connection) -> Result<(), String> {
    if table_exists(conn, "job_searches")? && !table_has_column(conn, "job_searches", "title")? {
        conn.execute_batch(
            "
            ALTER TABLE job_searches RENAME TO legacy_job_searches_before_appa_2;
            CREATE TABLE job_searches (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                location TEXT,
                mode TEXT NOT NULL,
                level TEXT NOT NULL,
                source TEXT,
                notes TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT OR IGNORE INTO job_searches
                (id, title, location, mode, level, source, notes, created_at, updated_at)
            SELECT
                id,
                query,
                location,
                COALESCE(mode, 'cualquiera'),
                COALESCE(level, 'cualquiera'),
                source,
                NULL,
                created_at,
                created_at
            FROM legacy_job_searches_before_appa_2;
            ",
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn migrate_legacy_inbox_items(conn: &Connection) -> Result<(), String> {
    if table_exists(conn, "inbox_items")? && !table_has_column(conn, "inbox_items", "text")? {
        if table_exists(conn, "legacy_inbox_items_before_appa_2")? {
            return Err(
                "Existe una migración anterior incompleta de inbox_items; no se sobrescribirá."
                    .to_string(),
            );
        }
        conn.execute_batch(
            "
            ALTER TABLE inbox_items RENAME TO legacy_inbox_items_before_appa_2;
            CREATE TABLE inbox_items (
                id TEXT PRIMARY KEY,
                text TEXT NOT NULL,
                source TEXT NOT NULL DEFAULT 'quick_capture',
                archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO inbox_items (id, text, source, archived, created_at, updated_at)
            SELECT
                'legacy-' || CAST(id AS TEXT),
                CASE
                    WHEN trim(COALESCE(subject, '')) <> '' THEN trim(subject)
                    WHEN trim(COALESCE(sender, '')) <> '' THEN 'Mensaje de ' || trim(sender)
                    WHEN trim(COALESCE(url, '')) <> '' THEN trim(url)
                    ELSE 'Captura importada de Appa'
                END,
                COALESCE(NULLIF(trim(source), ''), 'legacy'),
                0,
                created_at,
                created_at
            FROM legacy_inbox_items_before_appa_2;
            ",
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn migrate_legacy_reminders(conn: &Connection) -> Result<(), String> {
    if !table_exists(conn, "reminders")?
        || foreign_key_targets(conn, "reminders")? == vec!["tasks".to_string()]
    {
        return Ok(());
    }
    if table_exists(conn, "legacy_reminders_before_appa_2")? {
        return Err(
            "Existe una migración anterior incompleta de reminders; no se sobrescribirá."
                .to_string(),
        );
    }
    conn.execute_batch(
        "
        ALTER TABLE reminders RENAME TO legacy_reminders_before_appa_2;
        CREATE TABLE reminders (
            id TEXT PRIMARY KEY,
            task_id TEXT,
            title TEXT NOT NULL,
            remind_at TEXT NOT NULL,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        INSERT INTO reminders
            (id, task_id, title, remind_at, completed, created_at, updated_at)
        SELECT
            id,
            CASE
                WHEN task_id IS NULL THEN NULL
                WHEN EXISTS (SELECT 1 FROM tasks WHERE tasks.id = CAST(old.task_id AS TEXT))
                    THEN CAST(task_id AS TEXT)
                ELSE NULL
            END,
            title,
            remind_at,
            COALESCE(completed, 0),
            created_at,
            COALESCE(NULLIF(updated_at, ''), created_at)
        FROM legacy_reminders_before_appa_2 AS old;
        ",
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn ensure_column(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), String> {
    if table_exists(conn, table)? && !table_has_column(conn, table, column)? {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {definition}"),
            [],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn init_database() -> Result<(), String> {
    let conn = open_connection()?;
    init_connection(&conn)
}

pub(crate) fn init_connection(conn: &Connection) -> Result<(), String> {
    // WAL permite que Appa y el puente local de Jarvis lean al mismo tiempo sin
    // bloquear las escrituras breves de la interfaz. No cambia el contenido ni
    // elimina tablas existentes y SQLite conserva la recuperación transaccional.
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|error| error.to_string())?;
    conn.execute_batch("SAVEPOINT appa_schema_init;")
        .map_err(|error| error.to_string())?;
    let result = init_schema(conn);
    match result {
        Ok(()) => conn
            .execute_batch("RELEASE SAVEPOINT appa_schema_init;")
            .map_err(|error| error.to_string()),
        Err(error) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT appa_schema_init; RELEASE SAVEPOINT appa_schema_init;",
            );
            Err(error)
        }
    }
}

pub(crate) fn init_schema(conn: &Connection) -> Result<(), String> {
    migrate_legacy_tasks(conn)?;
    migrate_legacy_job_searches(conn)?;
    migrate_legacy_inbox_items(conn)?;

    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT,
            due_date TEXT,
            reminder_at TEXT,
            project_id TEXT,
            priority TEXT NOT NULL DEFAULT 'media',
            category TEXT NOT NULL DEFAULT 'personal',
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            status TEXT NOT NULL DEFAULT 'active',
            target_date TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS calendar_events (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            description TEXT,
            start_at TEXT NOT NULL,
            end_at TEXT,
            source_type TEXT NOT NULL DEFAULT 'manual',
            source_id TEXT,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS activity_events (
            id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT,
            source_type TEXT,
            source_id TEXT,
            severity TEXT NOT NULL DEFAULT 'info',
            read INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS inbox_items (
            id TEXT PRIMARY KEY,
            text TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'quick_capture',
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            task_id TEXT,
            title TEXT NOT NULL,
            remind_at TEXT NOT NULL,
            completed INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS focus_sessions (
            id TEXT PRIMARY KEY,
            task_id TEXT,
            task_title TEXT,
            duration_minutes INTEGER NOT NULL,
            remaining_seconds INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            started_at TEXT NOT NULL,
            planned_end_at TEXT,
            paused_at TEXT,
            paused_seconds INTEGER NOT NULL DEFAULT 0,
            ended_at TEXT,
            completed INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS dashboard_layout (
            widget_id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            visible INTEGER NOT NULL DEFAULT 1,
            size TEXT NOT NULL DEFAULT 'medium',
            expanded INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS news_sources (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            url TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS news_articles (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            source TEXT NOT NULL,
            category TEXT NOT NULL,
            summary TEXT NOT NULL,
            url TEXT NOT NULL UNIQUE,
            published_at TEXT NOT NULL,
            queried_at TEXT NOT NULL,
            read INTEGER NOT NULL DEFAULT 0,
            favorite INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS market_assets (
            symbol TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            asset_type TEXT NOT NULL DEFAULT 'stock',
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS market_prices (
            symbol TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            asset_type TEXT NOT NULL,
            price REAL,
            change_percent REAL,
            open REAL,
            high REAL,
            low REAL,
            volume REAL,
            currency TEXT NOT NULL DEFAULT 'USD',
            provider TEXT NOT NULL,
            status TEXT NOT NULL,
            data_quality TEXT NOT NULL DEFAULT 'cache',
            error TEXT,
            last_updated TEXT
        );

        CREATE TABLE IF NOT EXISTS market_history (
            id TEXT PRIMARY KEY,
            symbol TEXT NOT NULL,
            label TEXT NOT NULL,
            value REAL NOT NULL,
            recorded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_searches (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            location TEXT,
            mode TEXT NOT NULL,
            level TEXT NOT NULL,
            source TEXT,
            notes TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_listings (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            company TEXT NOT NULL,
            location TEXT,
            mode TEXT,
            level TEXT,
            source TEXT,
            url TEXT,
            description TEXT,
            notes TEXT,
            score INTEGER,
            matches TEXT,
            gaps TEXT,
            checklist TEXT,
            status TEXT NOT NULL DEFAULT 'result',
            posted_at TEXT,
            saved_at TEXT,
            applied_at TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_conversations (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_messages (
            id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS ai_generated_plans (
            id TEXT PRIMARY KEY,
            source_type TEXT NOT NULL,
            source_name TEXT,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS python_exercises (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            code TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS python_execution_results (
            id TEXT PRIMARY KEY,
            exercise_id TEXT,
            stdout TEXT NOT NULL,
            stderr TEXT NOT NULL,
            exit_code INTEGER,
            timed_out INTEGER NOT NULL DEFAULT 0,
            duration_ms INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY(exercise_id) REFERENCES python_exercises(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS documents (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            file_name TEXT NOT NULL,
            file_type TEXT NOT NULL,
            content TEXT NOT NULL,
            notes TEXT,
            page_count INTEGER,
            metadata TEXT,
            project_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS app_logs (
            id TEXT PRIMARY KEY,
            level TEXT NOT NULL,
            target TEXT NOT NULL,
            message TEXT NOT NULL,
            details TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS automations (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            trigger_type TEXT NOT NULL,
            condition_json TEXT,
            action_type TEXT NOT NULL,
            action_json TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            last_run_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_profile (
            id TEXT PRIMARY KEY,
            roles TEXT NOT NULL DEFAULT '',
            locations TEXT NOT NULL DEFAULT '',
            mode TEXT NOT NULL DEFAULT 'remoto',
            level TEXT NOT NULL DEFAULT 'junior',
            skills TEXT NOT NULL DEFAULT '',
            languages TEXT NOT NULL DEFAULT '',
            excluded_words TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS jarvis_bridge_requests (
            request_key TEXT PRIMARY KEY,
            operation TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            response_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        ",
    )
    .map_err(|error| error.to_string())?;

    // Versiones anteriores ya tenían `reminders`, pero no estos campos. Deben
    // existir antes de importar recordatorios desde tareas.
    ensure_column(conn, "reminders", "completed", "INTEGER NOT NULL DEFAULT 0")?;
    ensure_column(conn, "reminders", "updated_at", "TEXT NOT NULL DEFAULT ''")?;
    migrate_legacy_reminders(conn)?;

    // Registra recordatorios de versiones previas sin reactivar los que ya
    // fueron entregados: INSERT OR IGNORE conserva el estado existente.
    conn.execute(
        "INSERT OR IGNORE INTO reminders
         (id, task_id, title, remind_at, completed, created_at, updated_at)
         SELECT 'task-' || id, id, title, reminder_at, 0, created_at, updated_at
         FROM tasks WHERE reminder_at IS NOT NULL",
        [],
    )
    .map_err(|error| error.to_string())?;

    ensure_column(conn, "tasks", "reminder_at", "TEXT")?;
    ensure_column(conn, "tasks", "project_id", "TEXT")?;
    ensure_column(conn, "focus_sessions", "task_title", "TEXT")?;
    ensure_column(
        conn,
        "focus_sessions",
        "remaining_seconds",
        "INTEGER NOT NULL DEFAULT 1500",
    )?;
    ensure_column(
        conn,
        "focus_sessions",
        "status",
        "TEXT NOT NULL DEFAULT 'completed'",
    )?;
    ensure_column(conn, "focus_sessions", "planned_end_at", "TEXT")?;
    ensure_column(conn, "focus_sessions", "paused_at", "TEXT")?;
    ensure_column(
        conn,
        "focus_sessions",
        "paused_seconds",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column(
        conn,
        "dashboard_layout",
        "size",
        "TEXT NOT NULL DEFAULT 'medium'",
    )?;
    ensure_column(conn, "job_searches", "notes", "TEXT")?;
    ensure_column(conn, "job_listings", "notes", "TEXT")?;
    ensure_column(conn, "job_listings", "score", "INTEGER")?;
    ensure_column(conn, "job_listings", "matches", "TEXT")?;
    ensure_column(conn, "job_listings", "gaps", "TEXT")?;
    ensure_column(conn, "job_listings", "checklist", "TEXT")?;
    ensure_column(conn, "market_prices", "open", "REAL")?;
    ensure_column(conn, "market_prices", "high", "REAL")?;
    ensure_column(conn, "market_prices", "low", "REAL")?;
    ensure_column(conn, "market_prices", "volume", "REAL")?;
    ensure_column(
        conn,
        "market_prices",
        "data_quality",
        "TEXT NOT NULL DEFAULT 'cache'",
    )?;
    ensure_column(conn, "documents", "page_count", "INTEGER")?;
    ensure_column(conn, "documents", "metadata", "TEXT")?;
    ensure_column(conn, "documents", "project_id", "TEXT")?;
    ensure_column(
        conn,
        "jarvis_bridge_requests",
        "fingerprint",
        "TEXT NOT NULL DEFAULT ''",
    )?;

    // Estos índices dependen de columnas agregadas por migraciones antiguas,
    // por lo que se crean solo después de `ensure_column`.
    conn.execute_batch(
        "
        CREATE INDEX IF NOT EXISTS idx_tasks_open_due
            ON tasks(completed, due_date, created_at);
        CREATE INDEX IF NOT EXISTS idx_tasks_project
            ON tasks(project_id, completed);
        CREATE INDEX IF NOT EXISTS idx_calendar_start
            ON calendar_events(start_at, completed);
        CREATE INDEX IF NOT EXISTS idx_activity_created
            ON activity_events(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_bridge_requests_created
            ON jarvis_bridge_requests(created_at);
        CREATE TABLE IF NOT EXISTS jarvis_sync (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
        INSERT OR IGNORE INTO jarvis_sync VALUES (1, 0);
        ",
    )
    .map_err(|error| error.to_string())?;

    for table in ["tasks", "projects", "calendar_events"] {
        for operation in ["INSERT", "UPDATE", "DELETE"] {
            conn.execute_batch(&format!(
                "CREATE TRIGGER IF NOT EXISTS jarvis_sync_{table}_{operation}
                 AFTER {operation} ON {table} BEGIN
                   UPDATE jarvis_sync SET revision = revision + 1 WHERE id=1;
                 END;"
            ))
            .map_err(|error| error.to_string())?;
        }
    }

    // Las claves de idempotencia solo protegen reintentos recientes. Limitar su
    // retención mantiene el almacén pequeño sin afectar tareas ni agenda.
    conn.execute(
        "DELETE FROM jarvis_bridge_requests
         WHERE operation != 'delivery.save' AND julianday(created_at) < julianday('now', '-30 days')",
        [],
    )
    .map_err(|error| error.to_string())?;

    conn.execute(
        "DELETE FROM activity_events
         WHERE read = 1 AND julianday(created_at) < julianday('now', '-180 days')",
        [],
    )
    .map_err(|error| error.to_string())?;
    conn.execute(
        "DELETE FROM activity_events
         WHERE id NOT IN (
             SELECT id FROM activity_events ORDER BY created_at DESC LIMIT 5000
         )",
        [],
    )
    .map_err(|error| error.to_string())?;

    seed_defaults(conn)
}

fn upsert_setting(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO NOTHING",
        params![key, value, now],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

fn seed_defaults(conn: &Connection) -> Result<(), String> {
    upsert_setting(conn, "theme", "premium-dark")?;
    upsert_setting(conn, "privacy_mode", "false")?;
    upsert_setting(conn, "sidebar_compact", "false")?;
    upsert_setting(conn, "ai_provider", "ollama")?;
    upsert_setting(conn, "ollama_endpoint", "http://localhost:11434")?;
    upsert_setting(conn, "ollama_model", "gemma3:4b")?;
    upsert_setting(conn, "market_provider", "yahoo")?;
    upsert_setting(conn, "market_live_refresh_enabled", "false")?;
    upsert_setting(conn, "news_auto_refresh_on_open", "false")?;
    upsert_setting(conn, "market_auto_refresh_on_open", "false")?;
    conn.execute(
        "UPDATE app_settings SET value = 'yahoo', updated_at = ?1
         WHERE key = 'market_provider' AND value = 'stooq'",
        params![Utc::now().to_rfc3339()],
    )
    .map_err(|error| error.to_string())?;

    seed_news_sources(conn)?;
    seed_market_assets(conn)?;
    seed_job_searches(conn)?;
    seed_dashboard(conn)?;
    migrate_dashboard_layout_v2(conn)?;
    Ok(())
}

fn seed_news_sources(conn: &Connection) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let sources = [
        (
            "the-verge",
            "The Verge",
            "https://www.theverge.com/rss/index.xml",
            "Tecnología general",
        ),
        (
            "techcrunch",
            "TechCrunch",
            "https://techcrunch.com/feed/",
            "Startups",
        ),
        (
            "ars-technica",
            "Ars Technica",
            "https://feeds.arstechnica.com/arstechnica/index",
            "Tecnología general",
        ),
        (
            "mit-tech-review",
            "MIT Technology Review",
            "https://www.technologyreview.com/feed/",
            "Tecnología general",
        ),
        (
            "venturebeat-ai",
            "VentureBeat AI",
            "https://venturebeat.com/category/ai/feed/",
            "Inteligencia artificial",
        ),
        (
            "google-ai",
            "Google AI Blog",
            "https://blog.google/technology/ai/rss/",
            "Inteligencia artificial",
        ),
        (
            "openai-blog",
            "OpenAI Blog",
            "https://openai.com/blog/rss.xml",
            "Inteligencia artificial",
        ),
        (
            "nvidia-blog",
            "NVIDIA Blog",
            "https://blogs.nvidia.com/feed/",
            "Hardware e IA",
        ),
        (
            "bleeping-computer",
            "BleepingComputer",
            "https://www.bleepingcomputer.com/feed/",
            "Ciberseguridad",
        ),
    ];
    for (id, name, url, category) in sources {
        conn.execute(
            "INSERT OR IGNORE INTO news_sources (id, name, url, category, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5)",
            params![id, name, url, category, now],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn seed_market_assets(conn: &Connection) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let assets = [
        ("AAPL", "Apple", "stock"),
        ("MSFT", "Microsoft", "stock"),
        ("NVDA", "NVIDIA", "stock"),
        ("AMD", "AMD", "stock"),
        ("GOOGL", "Alphabet", "stock"),
        ("AMZN", "Amazon", "stock"),
        ("META", "Meta", "stock"),
        ("TSLA", "Tesla", "stock"),
        ("QQQ", "Invesco QQQ", "index"),
        ("SPY", "SPDR S&P 500 ETF", "index"),
        ("GLD", "SPDR Gold Shares", "metal"),
        ("SLV", "iShares Silver Trust", "metal"),
    ];
    for (symbol, name, asset_type) in assets {
        conn.execute(
            "INSERT OR IGNORE INTO market_assets (symbol, name, asset_type, enabled, created_at, updated_at)
             VALUES (?1, ?2, ?3, 1, ?4, ?4)",
            params![symbol, name, asset_type, now],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn seed_job_searches(conn: &Connection) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let searches = [
        (
            "software-dev-intern-remote",
            "Software Developer Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Remotive",
        ),
        (
            "junior-software-dev-remote-latam",
            "Junior Software Developer",
            "Remote LATAM",
            "remoto",
            "junior",
            "Remotive",
        ),
        (
            "pasantia-ti-ecuador",
            "Pasantía TI",
            "Ecuador",
            "cualquiera",
            "pasantia",
            "Búsqueda externa",
        ),
        (
            "desarrollador-junior-ecuador",
            "Desarrollador Junior",
            "Ecuador",
            "cualquiera",
            "junior",
            "Búsqueda externa",
        ),
        (
            "frontend-junior-remote",
            "Frontend Developer Junior",
            "Remote",
            "remoto",
            "junior",
            "Remotive",
        ),
        (
            "backend-junior-remote",
            "Backend Developer Junior",
            "Remote",
            "remoto",
            "junior",
            "Remotive",
        ),
        (
            "fullstack-junior-remote",
            "Full Stack Developer Junior",
            "Remote",
            "remoto",
            "junior",
            "Remotive",
        ),
        (
            "qa-tester-junior-remote",
            "QA Tester Junior",
            "Remote",
            "remoto",
            "junior",
            "Búsqueda externa",
        ),
        (
            "data-analyst-intern-remote",
            "Data Analyst Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Arbeitnow",
        ),
        (
            "junior-data-analyst-remote-latam",
            "Junior Data Analyst",
            "Remote LATAM",
            "remoto",
            "junior",
            "Arbeitnow",
        ),
        (
            "ai-intern-remote",
            "AI Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Búsqueda externa",
        ),
        (
            "ml-intern-remote",
            "Machine Learning Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Búsqueda externa",
        ),
        (
            "bi-intern-remote",
            "Business Intelligence Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Búsqueda externa",
        ),
        (
            "cybersecurity-intern-remote",
            "Cybersecurity Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Remotive",
        ),
        (
            "soc-analyst-junior-remote",
            "SOC Analyst Junior",
            "Remote",
            "remoto",
            "junior",
            "Búsqueda externa",
        ),
        (
            "cloud-intern-remote",
            "Cloud Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Remotive",
        ),
        (
            "devops-intern-remote",
            "DevOps Intern",
            "Remote",
            "remoto",
            "pasantia",
            "Remotive",
        ),
        (
            "it-support-intern-ecuador",
            "IT Support Intern",
            "Ecuador",
            "cualquiera",
            "pasantia",
            "Búsqueda externa",
        ),
        (
            "soporte-ti-ecuador",
            "Soporte TI",
            "Ecuador",
            "cualquiera",
            "junior",
            "Búsqueda externa",
        ),
    ];
    for (id, title, location, mode, level, source) in searches {
        conn.execute(
            "INSERT OR IGNORE INTO job_searches (id, title, location, mode, level, source, notes, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7, ?7)",
            params![id, title, location, mode, level, source, now],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn seed_dashboard(conn: &Connection) -> Result<(), String> {
    let now = Utc::now().to_rfc3339();
    let widgets = [
        ("daily", 0, "wide"),
        ("tasks", 1, "medium"),
        ("system", 2, "wide"),
        ("focus", 3, "medium"),
        ("news", 4, "wide"),
        ("jobs", 5, "medium"),
        ("market", 6, "medium"),
        ("ai", 7, "medium"),
        ("quick", 8, "medium"),
    ];
    for (id, position, size) in widgets {
        conn.execute(
            "INSERT OR IGNORE INTO dashboard_layout (widget_id, position, visible, size, expanded, updated_at)
             VALUES (?1, ?2, 1, ?3, 0, ?4)",
            params![id, position, size, now],
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn migrate_dashboard_layout_v2(conn: &Connection) -> Result<(), String> {
    let installed_version: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = 'dashboard_layout_version'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if installed_version.as_deref() == Some("2") {
        return Ok(());
    }

    let now = Utc::now().to_rfc3339();
    let layout = [
        ("daily", 0, "wide"),
        ("tasks", 1, "medium"),
        ("system", 2, "wide"),
        ("focus", 3, "medium"),
        ("news", 4, "wide"),
        ("jobs", 5, "medium"),
        ("market", 6, "medium"),
        ("ai", 7, "medium"),
        ("quick", 8, "medium"),
    ];
    for (widget_id, position, size) in layout {
        conn.execute(
            "UPDATE dashboard_layout
             SET position = ?2, size = ?3, expanded = 0, updated_at = ?4
             WHERE widget_id = ?1",
            params![widget_id, position, size, now],
        )
        .map_err(|error| error.to_string())?;
    }
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES ('dashboard_layout_version', '2', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![now],
    )
    .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_tasks_migrate_without_losing_rows_or_breaking_indexes() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "
            CREATE TABLE tasks (
                id INTEGER PRIMARY KEY,
                title TEXT NOT NULL,
                notes TEXT,
                due_at TEXT,
                priority TEXT,
                done INTEGER,
                created_at TEXT NOT NULL
            );
            INSERT INTO tasks(title, notes, due_at, priority, done, created_at)
            VALUES ('Entregar proyecto', 'Conservar esta nota', '2026-08-12', 'alta', 0,
                    '2026-08-10T10:00:00Z');
            ",
        )
        .expect("legacy fixture");

        init_connection(&conn).expect("non-destructive migration");

        let migrated: (String, String) = conn
            .query_row("SELECT title, description FROM tasks LIMIT 1", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .expect("migrated task");
        assert_eq!(migrated.0, "Entregar proyecto");
        assert_eq!(migrated.1, "Conservar esta nota");
        assert!(table_has_column(&conn, "tasks", "project_id").unwrap());
        assert!(table_has_column(&conn, "jarvis_bridge_requests", "fingerprint").unwrap());
        let index_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master
                 WHERE type = 'index' AND name = 'idx_tasks_project'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(index_exists, 1);
    }

    #[test]
    fn legacy_appa_schema_migrates_inbox_and_reminders_without_losing_rows() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        conn.execute_batch(
            "
            CREATE TABLE tasks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT,
                due_date TEXT,
                reminder_at TEXT,
                priority TEXT NOT NULL DEFAULT 'media',
                category TEXT NOT NULL DEFAULT 'personal',
                completed INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO tasks
                (id, title, description, due_date, reminder_at, priority, category,
                 completed, created_at, updated_at)
            VALUES
                ('task-old', 'Recordar entrega', '', NULL, '2026-08-20T09:00:00-05:00',
                 'alta', 'universidad', 0, '2026-08-10T10:00:00Z',
                 '2026-08-10T10:00:00Z');

            CREATE TABLE reminders (
                id TEXT PRIMARY KEY,
                task_id TEXT,
                title TEXT NOT NULL,
                remind_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            INSERT INTO reminders (id, task_id, title, remind_at, created_at)
            VALUES ('old-reminder', NULL, 'Conservar aviso', '2026-08-18T09:00:00-05:00',
                    '2026-08-10T10:00:00Z');

            CREATE TABLE inbox_items (
                id INTEGER PRIMARY KEY,
                source TEXT NOT NULL,
                sender TEXT,
                subject TEXT NOT NULL,
                received_at TEXT,
                url TEXT,
                important INTEGER DEFAULT 0,
                created_at TEXT NOT NULL
            );
            INSERT INTO inbox_items
                (id, source, sender, subject, received_at, url, important, created_at)
            VALUES
                (7, 'correo', 'persona@example.com', 'Mensaje conservado', NULL,
                 'https://example.com', 1, '2026-08-10T11:00:00Z');
            ",
        )
        .expect("legacy Appa fixture");

        init_connection(&conn).expect("non-destructive Appa migration");

        assert!(table_has_column(&conn, "reminders", "completed").unwrap());
        assert!(table_has_column(&conn, "reminders", "updated_at").unwrap());
        assert_eq!(
            foreign_key_targets(&conn, "reminders").unwrap(),
            vec!["tasks".to_string()]
        );
        let reminder_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM reminders", [], |row| row.get(0))
            .unwrap();
        assert_eq!(reminder_count, 2);
        conn.execute(
            "INSERT INTO reminders
             (id, task_id, title, remind_at, completed, created_at, updated_at)
             VALUES ('new-reminder', 'task-old', 'Nuevo aviso',
                     '2026-08-20T09:00:00-05:00', 0,
                     '2026-08-10T10:00:00Z', '2026-08-10T10:00:00Z')",
            [],
        )
        .expect("new reminders reference current tasks");

        let migrated: (String, String, String) = conn
            .query_row(
                "SELECT id, text, source FROM inbox_items WHERE id = 'legacy-7'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .expect("migrated inbox item");
        assert_eq!(migrated.0, "legacy-7");
        assert_eq!(migrated.1, "Mensaje conservado");
        assert_eq!(migrated.2, "correo");
        let preserved_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM legacy_inbox_items_before_appa_2",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(preserved_count, 1);

        init_connection(&conn).expect("idempotent Appa migration");
        let inbox_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM inbox_items", [], |row| row.get(0))
            .unwrap();
        assert_eq!(inbox_count, 1);
    }

    #[test]
    fn bridge_request_retention_uses_real_datetime_comparison() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_connection(&conn).expect("schema");
        conn.execute(
            "INSERT INTO jarvis_bridge_requests
             (request_key, operation, fingerprint, response_json, created_at)
             VALUES ('old-request', 'tasks.create', 'old', '{}', '2020-01-01T00:00:00Z')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO jarvis_bridge_requests
             (request_key, operation, fingerprint, response_json, created_at)
             VALUES ('recent-request', 'tasks.create', 'new', '{}', ?1)",
            params![Utc::now().to_rfc3339()],
        )
        .unwrap();

        init_connection(&conn).expect("idempotent schema refresh");
        let remaining: Vec<String> = conn
            .prepare("SELECT request_key FROM jarvis_bridge_requests ORDER BY request_key")
            .unwrap()
            .query_map([], |row| row.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(remaining, vec!["recent-request"]);
    }

    #[test]
    fn dashboard_layout_v2_repairs_once_then_preserves_customization() {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_connection(&conn).expect("schema and dashboard migration");

        let version: String = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'dashboard_layout_version'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(version, "2");

        let layout: Vec<(String, i64, String)> = conn
            .prepare("SELECT widget_id, position, size FROM dashboard_layout ORDER BY position ASC")
            .unwrap()
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(
            layout,
            vec![
                ("daily".into(), 0, "wide".into()),
                ("tasks".into(), 1, "medium".into()),
                ("system".into(), 2, "wide".into()),
                ("focus".into(), 3, "medium".into()),
                ("news".into(), 4, "wide".into()),
                ("jobs".into(), 5, "medium".into()),
                ("market".into(), 6, "medium".into()),
                ("ai".into(), 7, "medium".into()),
                ("quick".into(), 8, "medium".into()),
            ]
        );

        conn.execute(
            "UPDATE dashboard_layout SET position = 8, size = 'compact' WHERE widget_id = 'daily'",
            [],
        )
        .unwrap();
        init_connection(&conn).expect("idempotent schema refresh");
        let customized: (i64, String) = conn
            .query_row(
                "SELECT position, size FROM dashboard_layout WHERE widget_id = 'daily'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(customized, (8, "compact".into()));
    }
}
