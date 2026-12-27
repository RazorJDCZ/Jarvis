from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest

from jarvis.actions.catalog import ActionCatalog, ActionSecurityError
from jarvis.actions.models import (
    ActionName,
    ActionPlan,
    ActionRisk,
    ActionSource,
    ExecutionResult,
    PreparedWorkflow,
)
from jarvis.actions.windows import DialogInfo, InstalledApp
from jarvis.capabilities.gaming import GameInfo
from jarvis.config import Settings


def catalog(tmp_path: Path) -> ActionCatalog:
    return ActionCatalog(tmp_path, "https://www.google.com/search?q={query}")


def test_every_declared_action_has_a_catalog_entry(tmp_path: Path) -> None:
    names = catalog(tmp_path).action_names
    expected = {
        name.value
        for name in ActionName
        if name not in {ActionName.DIALOG_CHOOSE, ActionName.WORKFLOW_RUN, ActionName.DESKTOP_PRO}
    }

    assert len(names) == len(expected)
    assert set(names) == expected


def test_desktop_pro_cannot_be_selected_by_the_generic_action_catalog(tmp_path: Path) -> None:
    with pytest.raises(ActionSecurityError):
        catalog(tmp_path).prepare(ActionPlan(ActionName.DESKTOP_PRO, {"instruction": "haz clic"}))


def test_capability_package_can_be_disabled_without_changing_base_catalog(tmp_path: Path) -> None:
    settings = Settings(project_root=tmp_path, capabilities_enabled=False)
    action_catalog = ActionCatalog(
        settings.data_dir,
        settings.browser_search_url,
        settings,
    )

    assert action_catalog.capabilities is None
    assert ActionName.APP_OPEN.value in action_catalog.action_names


def test_developer_workspace_name_is_case_insensitive(tmp_path: Path) -> None:
    prepared = catalog(tmp_path).prepare(
        ActionPlan(ActionName.DEV_SEARCH, {"workspace": "Jarvis", "query": "ActionEngine"})
    )

    assert prepared.arguments["workspace"] == "jarvis"


def test_mail_reply_locks_exact_message_version_recipient_and_body(tmp_path: Path) -> None:
    action_catalog = catalog(tmp_path)
    item = {
        "id": "mail-id",
        "version": "message-v1",
        "email": "owner@example.com",
        "sender": "Profesor <prof@example.com>",
        "subject": "Informe",
    }
    mail = SimpleNamespace(
        resolve=lambda selector: item,
        reply_preview=lambda identifier, body, version: {
            "recipient": "reply@example.com",
            "subject": "Informe",
            "body": body.strip(),
        },
    )
    action_catalog.capabilities = SimpleNamespace(mail=mail)

    prepared = action_catalog.prepare(
        ActionPlan(
            ActionName.MAIL_REPLY,
            {"selector": "profesor", "body": "  Gracias, recibido.  "},
        )
    )

    assert prepared.risk is ActionRisk.HIGH
    assert prepared.arguments == {
        "mail_id": "mail-id",
        "version": "message-v1",
        "body": "Gracias, recibido.",
    }
    assert "reply@example.com" in prepared.description
    assert "Gracias, recibido." in prepared.description


def test_calendar_update_locks_cached_etag_and_codex_requires_exact_project(
    tmp_path: Path,
) -> None:
    action_catalog = catalog(tmp_path)
    event = {
        "id": "calendar:event",
        "etag": '"v1"',
        "title": "Clase",
        "description": "Original",
        "start_at": "2026-10-20T10:00:00-05:00",
        "end_at": "2026-10-20T11:00:00-05:00",
        "all_day": False,
        "reminders": [60],
    }
    action_catalog.capabilities = SimpleNamespace(
        organizer=SimpleNamespace(resolve_google_event=lambda selector: event),
        pro_project=lambda workspace, path: tmp_path / path,
    )

    calendar = action_catalog.prepare(
        ActionPlan(ActionName.GOOGLE_CALENDAR_UPDATE, {"selector": "Clase", "title": "Lab"})
    )
    codex = action_catalog.prepare(
        ActionPlan(
            ActionName.DEV_CODEX_TASK,
            {
                "workspace": "verano_2026",
                "project": "notas",
                "instruction": "agrega pruebas",
            },
        )
    )

    assert calendar.risk is ActionRisk.MEDIUM
    assert calendar.arguments["etag"] == '"v1"'
    assert calendar.arguments["title"] == "Lab"
    assert codex.risk is ActionRisk.HIGH and codex.arguments["project"] == "notas"
    assert codex.arguments["confirmed_project"] == str(tmp_path / "notas")
    with pytest.raises(ActionSecurityError):
        action_catalog.prepare(
            ActionPlan(
                ActionName.DEV_CODEX_TASK,
                {"workspace": "verano_2026", "instruction": "cambia todo"},
            )
        )


def test_static_application_is_low_risk(tmp_path: Path) -> None:
    action = catalog(tmp_path).prepare(ActionPlan(ActionName.APP_OPEN, {"app": "calculator"}))

    assert action.arguments == {"app": "calculator"}
    assert action.risk is ActionRisk.LOW


@pytest.mark.parametrize(
    ("spoken", "canonical"),
    [
        ("calculadora", "calculator"),
        ("bloc de notas", "notepad"),
        ("explorador de archivos", "explorer"),
        ("configuración", "settings"),
    ],
)
def test_catalog_normalizes_model_application_aliases(
    tmp_path: Path,
    spoken: str,
    canonical: str,
) -> None:
    action = catalog(tmp_path).prepare(ActionPlan(ActionName.APP_OPEN, {"app": spoken}))

    assert action.arguments == {"app": canonical}


def test_installed_start_menu_application_requires_confirmation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    installed = InstalledApp("Spotify", "Spotify.App!Spotify")
    monkeypatch.setattr(
        action_catalog.apps,
        "find_installed_apps",
        lambda _name: (installed,),
    )

    action = action_catalog.prepare(ActionPlan(ActionName.APP_OPEN, {"app": "spotify"}))

    assert action.arguments["app_id"] == "Spotify.App!Spotify"
    assert action.arguments["display_name"] == "Spotify"
    assert action.risk is ActionRisk.MEDIUM
    assert "Spotify" in action.description


def test_desktop_application_launcher_is_locked_for_confirmation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    executable = tmp_path / "Appa Jarvis.exe"
    installed = InstalledApp(
        "Appa Jarvis",
        "",
        str(executable),
        str(executable),
    )
    monkeypatch.setattr(
        action_catalog.apps,
        "find_installed_apps",
        lambda _name: (installed,),
    )

    action = action_catalog.prepare(ActionPlan(ActionName.APP_OPEN, {"app": "appa"}))

    assert action.arguments == {
        "app": "appa",
        "app_id": "",
        "display_name": "Appa Jarvis",
        "target_path": str(executable),
        "shortcut_path": str(executable),
    }
    assert action.risk is ActionRisk.MEDIUM


def test_unknown_application_name_falls_back_to_installed_game(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    game = GameInfo(
        "Sugar",
        "Rocket League®",
        "epic",
        "com.epicgames.launcher://apps/Sugar?action=launch&silent=true",
    )
    action_catalog.capabilities = SimpleNamespace(find_games=lambda _name: (game,))
    monkeypatch.setattr(action_catalog.apps, "find_installed_apps", lambda _name: ())

    action = action_catalog.prepare(
        ActionPlan(ActionName.APP_OPEN, {"app": "rocket league"})
    )

    assert action.name is ActionName.GAME_LAUNCH
    assert action.arguments == {
        "game": "Sugar",
        "platform": "epic",
        "display_name": "Rocket League®",
        "launch_target": "com.epicgames.launcher://apps/Sugar?action=launch&silent=true",
    }
    assert action.risk is ActionRisk.MEDIUM
    assert action.description == "Abrir el juego instalado Rocket League®"


def test_explicit_game_launch_is_locked_to_manifest(
    tmp_path: Path,
) -> None:
    action_catalog = catalog(tmp_path)
    game = GameInfo("123", "Minecraft", "steam", "steam://rungameid/123")
    action_catalog.capabilities = SimpleNamespace(find_games=lambda _name: (game,))

    action = action_catalog.prepare(
        ActionPlan(ActionName.GAME_LAUNCH, {"game": "minecraft"})
    )

    assert action.arguments == {
        "game": "123",
        "platform": "steam",
        "display_name": "Minecraft",
        "launch_target": "steam://rungameid/123",
    }
    assert action.description == "Abrir el juego instalado Minecraft"


def test_application_noun_is_removed_before_inventory_lookup(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    requested: list[str] = []

    def find(name: str) -> tuple[InstalledApp, ...]:
        requested.append(name)
        return (InstalledApp("Discord", "Discord.App"),)

    monkeypatch.setattr(action_catalog.apps, "find_installed_apps", find)

    action_catalog.prepare(ActionPlan(ActionName.APP_OPEN, {"app": "aplicación Discord"}))

    assert requested == ["discord"]


@pytest.mark.parametrize("app", ["powershell", "unknown program", "../../cmd.exe"])
def test_unknown_applications_are_blocked(tmp_path: Path, app: str) -> None:
    with pytest.raises(ActionSecurityError, match="No encontré"):
        catalog(tmp_path).prepare(ActionPlan(ActionName.APP_OPEN, {"app": app}))


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example.com", "https://example.com/"),
        ("www.example.com/path?q=1", "https://www.example.com/path?q=1"),
        ("https://example.com/demo", "https://example.com/demo"),
        ("http://127.0.0.1:8765", "http://127.0.0.1:8765/"),
        ("http://[::1]:8765/demo", "http://[::1]:8765/demo"),
    ],
)
def test_http_urls_are_normalized(tmp_path: Path, raw: str, expected: str) -> None:
    action = catalog(tmp_path).prepare(ActionPlan(ActionName.BROWSER_OPEN, {"url": raw}))

    assert action.arguments["url"] == expected


@pytest.mark.parametrize(
    ("spoken", "canonical"),
    [("Google Chrome", "chrome"), ("Microsoft Edge", "edge"), ("Brave", "brave")],
)
def test_browser_name_is_normalized(
    tmp_path: Path,
    spoken: str,
    canonical: str,
) -> None:
    action = catalog(tmp_path).prepare(
        ActionPlan(
            ActionName.BROWSER_OPEN,
            {"url": "https://example.com", "browser": spoken},
        )
    )

    assert action.arguments["browser"] == canonical


def test_unknown_browser_is_rejected(tmp_path: Path) -> None:
    with pytest.raises(ActionSecurityError, match="Chrome, Edge o Brave"):
        catalog(tmp_path).prepare(
            ActionPlan(
                ActionName.BROWSER_OPEN,
                {"url": "https://example.com", "browser": "Firefox"},
            )
        )


def test_appa_reads_are_low_risk_and_mutations_require_confirmation(tmp_path: Path) -> None:
    action_catalog = catalog(tmp_path)
    reads = (
        ActionName.PROJECT_LIST,
        ActionName.CALENDAR_LIST,
        ActionName.INBOX_LIST,
        ActionName.FOCUS_STATUS,
    )
    mutations = (
        ActionPlan(ActionName.PROJECT_CREATE, {"name": "Portafolio"}),
        ActionPlan(
            ActionName.CALENDAR_CREATE,
            {"title": "Demo", "start_at": "mañana a las 9"},
        ),
        ActionPlan(ActionName.INBOX_CAPTURE, {"text": "Idea privada"}),
        ActionPlan(ActionName.FOCUS_START, {"duration_minutes": 25}),
    )

    assert all(action_catalog.prepare(ActionPlan(name)).risk is ActionRisk.LOW for name in reads)
    assert all(action_catalog.prepare(plan).risk is ActionRisk.MEDIUM for plan in mutations)


@pytest.mark.parametrize(
    "plan",
    [
        ActionPlan(ActionName.TASK_CREATE, {"title": "Demo", "priority": "urgente"}),
        ActionPlan(ActionName.TASK_CREATE, {"title": "Demo", "category": "secreta"}),
        ActionPlan(ActionName.FOCUS_START, {"duration_minutes": 181}),
        ActionPlan(ActionName.INBOX_CAPTURE, {"text": "x" * 4_001}),
    ],
)
def test_appa_mutation_arguments_are_bounded(tmp_path: Path, plan: ActionPlan) -> None:
    with pytest.raises(ActionSecurityError):
        catalog(tmp_path).prepare(plan)


def test_ambiguous_installed_application_requires_full_name(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    monkeypatch.setattr(
        action_catalog.apps,
        "find_installed_apps",
        lambda _name: (
            InstalledApp("Visual Studio Code", "Code"),
            InstalledApp("Visual Studio Installer", "Installer"),
        ),
    )

    with pytest.raises(ActionSecurityError, match="varias aplicaciones"):
        action_catalog.prepare(ActionPlan(ActionName.APP_OPEN, {"app": "visual studio"}))


@pytest.mark.parametrize(
    "url",
    [
        "javascript:alert(1)",
        "file:///C:/secrets.txt",
        "data:text/html,hello",
        "https://user:password@example.com",
        "https://example.com:99999",
        "https://example.com:0",
        "https://example.com\nmalicious",
    ],
)
def test_unsafe_urls_are_blocked(tmp_path: Path, url: str) -> None:
    with pytest.raises(ActionSecurityError):
        catalog(tmp_path).prepare(ActionPlan(ActionName.BROWSER_OPEN, {"url": url}))


@pytest.mark.parametrize("level", [-1, 101, "alto", None, True])
def test_invalid_volume_levels_are_rejected(tmp_path: Path, level: object) -> None:
    with pytest.raises(ActionSecurityError):
        catalog(tmp_path).prepare(ActionPlan(ActionName.VOLUME_SET, {"level": level}))


@pytest.mark.parametrize("source", [ActionSource.LOCAL_MODEL, ActionSource.CODEX])
def test_model_planned_mutation_is_escalated(tmp_path: Path, source: ActionSource) -> None:
    action = catalog(tmp_path).prepare(
        ActionPlan(
            ActionName.VOLUME_SET,
            {"level": 25},
            source=source,
        )
    )
    read_only = catalog(tmp_path).prepare(ActionPlan(ActionName.WINDOW_LIST, source=source))

    assert action.risk is ActionRisk.MEDIUM
    assert read_only.risk is ActionRisk.LOW


def test_sensitive_actions_have_expected_risk(tmp_path: Path) -> None:
    action_catalog = catalog(tmp_path)

    assert (
        action_catalog.prepare(
            ActionPlan(ActionName.BROWSER_FILL, {"field": "Nombre", "text": "Juandi"})
        ).risk
        is ActionRisk.MEDIUM
    )
    assert (
        action_catalog.prepare(ActionPlan(ActionName.POINTER_CLICK, {"x": 50, "y": 50})).risk
        is ActionRisk.HIGH
    )
    assert (
        action_catalog.prepare(ActionPlan(ActionName.WINDOW_CLOSE, {"title": "Editor"})).risk
        is ActionRisk.MEDIUM
    )
    assert action_catalog.prepare(ActionPlan(ActionName.CLIPBOARD_READ)).risk is ActionRisk.MEDIUM
    assert (
        action_catalog.prepare(ActionPlan(ActionName.BROWSER_CLOSE_TAB)).risk is ActionRisk.MEDIUM
    )
    assert action_catalog.prepare(ActionPlan(ActionName.SCREENSHOT_TAKE)).risk is ActionRisk.MEDIUM
    assert action_catalog.prepare(ActionPlan(ActionName.SCREEN_DESCRIBE)).risk is ActionRisk.MEDIUM
    assert (
        action_catalog.prepare(ActionPlan(ActionName.SCREEN_CLICK, {"target": "Aceptar"})).risk
        is ActionRisk.HIGH
    )


@pytest.mark.parametrize(
    ("name", "target"),
    [
        (ActionName.BROWSER_CLICK, "Comprar ahora"),
        (ActionName.BROWSER_CLICK, "Enviar dinero"),
        (ActionName.UI_CLICK, "Eliminar todos los archivos"),
        (ActionName.UI_CLICK, "Delete account"),
        (ActionName.SCREEN_CLICK, "Confirmar compra"),
    ],
)
def test_destructive_or_financial_controls_are_blocked(
    tmp_path: Path,
    name: ActionName,
    target: str,
) -> None:
    with pytest.raises(ActionSecurityError, match="no lo activará"):
        catalog(tmp_path).prepare(ActionPlan(name, {"target": target}))


@pytest.mark.parametrize(
    ("name", "arguments"),
    [
        (ActionName.UI_HOTKEY, {"hotkey": "alt_f4"}),
        (ActionName.UI_TYPE, {"text": ""}),
        (ActionName.BROWSER_FILL, {"field": "x", "text": "a" * 1_001}),
        (ActionName.POINTER_SCROLL, {"amount": 0}),
        (ActionName.POINTER_CLICK, {"x": 50_000, "y": 1}),
        (ActionName.UI_KEY, {"key": "delete"}),
        (ActionName.CLIPBOARD_WRITE, {"text": "a" * 2_001}),
        (ActionName.BROWSER_OPEN_RESULT, {"index": 0}),
        (ActionName.BROWSER_OPEN_RESULT, {"index": 11}),
        (ActionName.SCREEN_ASK, {"question": ""}),
    ],
)
def test_argument_limits_are_enforced(
    tmp_path: Path,
    name: ActionName,
    arguments: dict[str, object],
) -> None:
    with pytest.raises(ActionSecurityError):
        catalog(tmp_path).prepare(ActionPlan(name, arguments))


@pytest.mark.asyncio
async def test_visual_pointer_confirmation_uses_cursor_guard(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    calls: list[str] = []
    monkeypatch.setattr(
        action_catalog.desktop,
        "click_if_cursor_unchanged",
        lambda _x, _y: calls.append("guarded") or ExecutionResult(True, "guarded"),
    )
    monkeypatch.setattr(
        action_catalog.desktop,
        "click",
        lambda _x, _y: calls.append("direct") or ExecutionResult(True, "direct"),
    )
    visual = action_catalog.prepare(
        ActionPlan(
            ActionName.POINTER_CLICK,
            {"x": 100, "y": 200},
            source=ActionSource.CONFIRMATION,
        )
    )
    explicit = action_catalog.prepare(ActionPlan(ActionName.POINTER_CLICK, {"x": 100, "y": 200}))

    await action_catalog.execute(visual)
    await action_catalog.execute(explicit)

    assert calls == ["guarded", "direct"]


@pytest.mark.asyncio
async def test_catalog_reports_new_windows_dialog_after_mutation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    dialog = DialogInfo(
        parent_handle=10,
        dialog_handle=20,
        title="Bloc de notas",
        message="¿Quieres guardar los cambios?",
        options=("Guardar", "No guardar", "Cancelar"),
    )
    monkeypatch.setattr(action_catalog.windows, "dialog_handles", lambda: frozenset())
    monkeypatch.setattr(action_catalog.windows, "wait_for_new_dialog", lambda _old: dialog)
    monkeypatch.setattr(
        action_catalog.windows,
        "close",
        lambda _title: ExecutionResult(True, "Cierre solicitado"),
    )
    action = action_catalog.prepare(ActionPlan(ActionName.WINDOW_CLOSE, {"title": "Bloc de notas"}))

    result = await action_catalog.execute(action)

    assert result.success is True
    assert result.details["dialog_confirmation_required"] is True
    assert result.details["dialog"]["options"] == ["Guardar", "No guardar", "Cancelar"]


@pytest.mark.asyncio
async def test_workflow_pauses_before_later_steps_when_dialog_appears(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    dialog = DialogInfo(10, 20, "Permiso", "¿Permitir acceso?", ("Permitir", "Denegar"))
    audio_calls: list[str] = []
    monkeypatch.setattr(action_catalog.windows, "dialog_handles", lambda: frozenset())
    monkeypatch.setattr(action_catalog.windows, "wait_for_new_dialog", lambda _old: dialog)
    monkeypatch.setattr(
        action_catalog.windows,
        "close",
        lambda _title: ExecutionResult(True, "Cierre solicitado"),
    )
    monkeypatch.setattr(
        action_catalog.audio,
        "get_level",
        lambda: audio_calls.append("volume") or ExecutionResult(True, "Volumen leído"),
    )
    workflow = PreparedWorkflow(
        steps=(
            action_catalog.prepare(ActionPlan(ActionName.WINDOW_CLOSE, {"title": "Aplicación"})),
            action_catalog.prepare(ActionPlan(ActionName.VOLUME_GET)),
        ),
        risk=ActionRisk.MEDIUM,
        description="Flujo con diálogo",
        source=ActionSource.DETERMINISTIC,
    )

    result = await action_catalog.execute(workflow)

    assert result.details["workflow_stopped_for_dialog"] is True
    assert result.details["completed_steps"] == 1
    assert audio_calls == []


@pytest.mark.asyncio
async def test_workflow_returns_the_verified_final_observation(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    action_catalog = catalog(tmp_path)
    monkeypatch.setattr(
        action_catalog.windows,
        "list_windows",
        lambda: ExecutionResult(True, "Ventanas verificadas."),
    )
    monkeypatch.setattr(
        action_catalog.audio,
        "get_level",
        lambda: ExecutionResult(True, "El volumen actual es 37%.", {"level": 37}),
    )
    workflow = PreparedWorkflow(
        steps=(
            action_catalog.prepare(ActionPlan(ActionName.WINDOW_LIST)),
            action_catalog.prepare(ActionPlan(ActionName.VOLUME_GET)),
        ),
        risk=ActionRisk.LOW,
        description="Inspección encadenada",
        source=ActionSource.DETERMINISTIC,
    )

    result = await action_catalog.execute(workflow)

    assert result.success is True
    assert result.details["final_result"] == "El volumen actual es 37%."
    assert result.details["steps"][1]["message"] == "El volumen actual es 37%."
    assert "Resultado final: El volumen actual es 37%." in result.message
