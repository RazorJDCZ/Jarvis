from datetime import datetime, timedelta
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from jarvis.capabilities.connectors import ConnectorError, TaskItem
from jarvis.actions.models import ActionName, ExecutionResult
from jarvis.services.day_assistant import command_intent
from jarvis.services.organizer import TZ
from test_workflows import mail_fixture, make_app


@pytest.mark.parametrize(("command", "intent"), [
    ("Oye Jarvis, ñaño, ¿cómo pinta mi día?", ("brief", "")),
    ("Ve, dame viendo qué tengo para hoy", ("brief", "")),
    ("Jarvis, dame el resumen antes de salir de casa", ("brief", "")),
    ("Ya compré el boleto para salir de casa", None),
    ("Oye Jerbys, ¿qué me falta para entregar Física, por favor?", ("radar", "fisica")),
    ("Ñaño, dame viendo el radar del proyecto Física", ("radar", "fisica")),
    ("Verás, hoy no alcanzo, reacomoda lo pendiente", ("replan", "day")),
    ("Chuta, se me cruzó la clase, ¿me puedes mover el bloque?", ("replan", "conflicts")),
    ("Oye, reprograma mis bloques de hoy", ("replan", "day")),
    ("Oye Jarvis, abre Fortnite porfa", None),
    ("Ñaño, apunta comprar pan", None),
    ("Me llegó un correo sobre el proyecto", None),
    ("Jarvis, organízame la entrega del correo de Física para el viernes", None),
])
def test_ecuadorian_language(command, intent):
    assert command_intent(command) == intent


@pytest.fixture
def day_setup(tmp_path, monkeypatch):
    app, project_dir = make_app(tmp_path)
    org = app.state.organizer
    import jarvis.services.day_assistant as module

    class QuitoTime(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2030, 3, 11, 7, tzinfo=TZ).astimezone(tz)

    monkeypatch.setattr(module, "datetime", QuitoTime)
    now = QuitoTime.now(TZ)
    org.refresh = AsyncMock()
    org.refresh_appa = AsyncMock()
    org.store.put("meta", "calendar_sync", {"synced": 1, "error": ""})
    project = {"id": "project-fisica", "name": "Física", "description": "", "target_date": "2030-03-14"}
    task = {"id": "task", "project_id": project["id"], "title": "Armar tabla", "due": "2030-03-11", "completed": False}
    block = {
        "id": "block", "title": "Preparar informe", "start_at": (now + timedelta(hours=2)).isoformat(),
        "end_at": (now + timedelta(hours=3)).isoformat(), "source_id": task["id"],
        "source_type": "manual", "updated_at": "2030-03-11T10:00:00Z",
    }
    org.store.put("meta", "appa", {"projects": [project], "tasks": [
        task, {**task, "id": "done", "completed": True},
    ], "events": [block], "revision": 12, "synced": 1})
    mail = mail_fixture(app)
    app.state.mail.store.update(mail["id"], priority="high", task_id="task")
    org.store.put("delivery", "delivery", {"state": "saved", "due": "2030-03-14",
                  "mail_id": mail["id"], "result": {"task": {"id": "task"}, "event_ids": ["block"]}})
    return app, org, project_dir, block


@pytest.mark.asyncio
async def test_real_chat_intents_link_and_report_changes(day_setup):
    app, org, project_dir, _ = day_setup
    engine = app.state.action_engine
    job = org.workflows.begin("a" * 32, {
        "workspace": "verano_2026", "project": "Fisica", "confirmed_project": str(project_dir),
        "instruction": "Prepara el informe de Física",
    })
    org.day_assistant.link_job("project-fisica", job["id"])
    initial = org.day_assistant.briefing()
    assert not initial["changes"] and initial["tasks"][0]["id"] == "task"
    cache = org.day_assistant.appa()
    cache["events"][0]["title"] = "Preparar versión final"
    cache["revision"] += 1
    org.store.put("meta", "appa", cache)
    brief = await engine.try_handle("pc", "Oye Jarvis, ñaño, ¿cómo pinta mi día?")
    assert "Cambió Preparar versión final" in brief.message
    assert brief.details == {"day_brief": True}
    radar = await engine.try_handle("remote:pixel:s", "Verás, ¿qué me falta para entregar Física?", remote=True)
    assert "Armar tabla" in radar.message and radar.details == {"day_radar": "project-fisica"}
    data = org.day_assistant.radar("project-fisica")
    assert data["completed"] == 1 and len(data["blocks"]) == len(data["mail"]) == len(data["jobs"]) == 1
    cache["projects"] = [{"id": "one", "name": "Física 1"}, {"id": "two", "name": "Física 2"}]
    org.store.put("meta", "appa", cache)
    ambiguous = await engine.try_handle("pc", "¿Qué me falta para entregar Física?")
    assert "Física 1" in ambiguous.message and "Física 2" in ambiguous.message


def test_conflict_and_retry_after_lost_response(day_setup):
    app, org, _, block = day_setup
    connector = Mock(check_reschedule=AsyncMock(), reschedule=AsyncMock(side_effect=[
        ConnectorError("Appa está desconectada"), {"event_ids": ["block"]},
    ]))
    org.capabilities.connectors = Mock(require_appa=Mock(return_value=connector), close=AsyncMock())
    with TestClient(app) as client:
        other = {**block, "id": "class", "title": "Clase de Física", "source": "Google Calendar"}
        org.store.put("google_event", "class", other)
        assert client.get("/api/organizer/brief").json()["conflicts"] == [["Clase de Física", "Preparar informe"]]
        conflict = client.post("/api/organizer/reschedule", json={"mode": "conflicts"}).json()
        assert [move["id"] for move in conflict["moves"]] == ["block"]
        first = client.post("/api/organizer/reschedule", json={"mode": "day"}).json()
        assert first["moves"][0]["start_at"].startswith("2030-03-12")
        connector.reschedule.assert_not_awaited()
        assert org.day_assistant.appa()["events"][0] == block
        endpoint = "/api/organizer/reschedule/" + first["id"] + "/approve"
        occupied = {**other, **{k: first["moves"][0][k] for k in ("start_at", "end_at")}}
        org.store.put("google_event", "class", occupied)
        assert client.post(endpoint, json={"selected": ["block"]}).status_code == 409
        connector.reschedule.assert_not_awaited()
        org.store.delete("google_event", "class")
        assert client.post(endpoint, json={"selected": ["block"]}).status_code == 503
        assert client.post(endpoint, json={"selected": ["block"]}).json()["state"] == "saved"
        assert client.post(endpoint, json={"selected": ["block"]}).json()["result"]["event_ids"] == ["block"]
        assert connector.reschedule.await_count == 2
        assert connector.reschedule.await_args_list[0] == connector.reschedule.await_args_list[1]
    assert org.store.get("delivery", "delivery")["result"]["event_ids"] == ["block"]


def test_share_idea_project_and_offline_task_retry(day_setup):
    app, org, _, _ = day_setup
    task = TaskItem("appa-task", "Bacán", "", None, False, "appa", "")
    connector = Mock(create_task=AsyncMock(side_effect=[ConnectorError("Abre Appa"), task]))
    org.capabilities.connectors = Mock(require_appa=Mock(return_value=connector), close=AsyncMock())
    with TestClient(app) as client:
        url = "/api/organizer/shared-capture"
        idea = {"request_id": "a" * 32, "destination": "idea", "text": "Ve, revisa https://example.org/apuntes"}
        assert client.post(url, json=idea).json()["text"] == idea["text"]
        image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aInQAAAAASUVORK5CYII="
        capture = {"request_id": "b" * 32, "destination": "project", "image": image, "project_id": "project-fisica"}
        assert client.post(url, json={**capture, "image": "PHN2Zz4="}).status_code == 400
        saved = client.post(url, json=capture).json()
        assert saved["image"] is True and "base64" not in str(saved)
        assert client.get(url + "/" + saved["id"] + "/image").headers["content-type"] == "image/png"
        assert client.get("/api/organizer/radar/project-fisica").json()["captures"][0]["id"] == saved["id"]
        assert org.day_assistant.radar("project-fisica", "remote:otro:inbox")["captures"] == []
        pending = {"request_id": "c" * 32, "destination": "task", "text": "Bacán\nGuarda los apuntes"}
        assert client.post(url, json=pending).status_code == 503
        saved_task = client.post(url, json=pending).json()
        assert saved_task["task_id"] == "appa-task"
        assert connector.create_task.await_args.kwargs["request_id"] == pending["request_id"]
        assert client.post(url, json=pending).json()["id"] == saved_task["id"]
        assert connector.create_task.await_count == 2


@pytest.mark.asyncio
async def test_brief_notification_is_opt_in_scoped_and_once_per_day(day_setup):
    _, org, _, _ = day_setup
    org.capabilities._notification_callback = AsyncMock()
    session = "remote:pixel:inbox"
    org.store.put("brief_settings", session, {"enabled": True, "time": "07:15"})
    now = datetime(2030, 3, 11, 7, 10, tzinfo=TZ)
    await org.day_assistant.notify_brief(now, [session, "remote:other:inbox"])
    assert not org.capabilities.outbox.pending(session)
    now = now.replace(minute=16)
    await org.day_assistant.notify_brief(now, [session, "remote:other:inbox"])
    await org.day_assistant.notify_brief(now, [session, "remote:other:inbox"])
    notices = org.capabilities.outbox.pending(session)
    assert [notice["url"] for notice in notices] == ["/organizer?brief=1"]
    assert not org.capabilities.outbox.pending("remote:other:inbox")
    assert org.capabilities.notifications("remote:pixel:chat", consume=True)[0]["url"] == "/organizer?brief=1"
    assert not org.capabilities.outbox.pending(session)
    org.capabilities._notification_callback.assert_awaited_once()


def test_chat_and_voice_use_same_action_payload(day_setup):
    app, _, _, _ = day_setup
    app.state.transcriber.transcribe = AsyncMock(return_value=(
        "Jarvis, chuta, se me cruzó la clase, ¿me puedes mover el bloque?", "es"
    ))
    with TestClient(app) as client:
        chat = client.post("/api/chat", json={
            "session_id": "pc", "message": "Oye Jarvis, ñaño, ¿qué me falta para entregar Física?"
        })
        assert chat.json()["action"]["details"]["day_radar"] == "project-fisica"
        voice = client.post("/api/voice/utterance", data={
            "session_id": "voice", "wake_mode": "false",
        }, files={"audio": ("fixture.wav", b"fixture", "audio/wav")})
        assert voice.json()["accepted"]
        assert "No encontré bloques" in voice.json()["response"]


@pytest.fixture
def tomorrow(day_setup):
    app, org, _, sample = day_setup
    cache = org.day_assistant.appa()
    task = cache["tasks"][0]
    cache["tasks"].extend([
        {**task, "id": "tomorrow", "title": "Entregar tabla", "due": "2030-03-12"},
        {**task, "id": "later", "title": "Entrega posterior", "due": "2030-03-13"},
    ])
    org.store.put("meta", "appa", cache)
    org.store.put("google_event", "tomorrow", {
        **sample, "id": "tomorrow", "title": "Examen de Física",
        "start_at": "2030-03-12T14:15:00Z", "end_at": "2030-03-12T16:00:00Z",
        "source": "Google Calendar",
    })
    mail = mail_fixture(app)
    app.state.mail.store.update(mail["id"], deadline="12 de marzo de 2030 a las 19:00")
    return app, org


def test_reported_rocket_league_exchange_keeps_tomorrow_separate(tomorrow):
    app, org = tomorrow
    engine = app.state.action_engine
    engine.catalog.apps.find_installed_apps = Mock(return_value=())
    org.capabilities.find_games = Mock(return_value=())
    engine.catalog.execute = AsyncMock()
    with TestClient(app) as client:
        def chat(text):
            return client.post("/api/chat", json={"session_id": "pc", "message": text}).json()

        combined = chat(
            "Oye, lo que sí te quería decir, ¿será que me puedes dar abriendo Rocket League "
            "y decirme qué no más tengo que saber mañana si tengo algún pendiente, porfa?"
        )
        assert combined["action"]["details"]["agenda_status"] == "completed"
        assert "Examen de Física a las 09:15" in combined["response"]
        assert "Entregar tabla" in combined["response"]
        assert "Informe de Física" in combined["response"]
        assert "No encontré una aplicación" in combined["response"]
        assert "Entrega posterior" not in combined["response"]
        assert "Preparar informe" not in combined["response"]
        followup = chat("Sí, por favor, tengo algo pendiente por mañana.")
        assert followup["action"]["status"] == "completed"
        assert "Entregar tabla" in followup["response"]
        assert "Rocket League" not in followup["response"] and "aplicación" not in followup["response"]
        org.capabilities.find_games.assert_called_once_with("rocket league")
        engine.catalog.execute.assert_not_awaited()


@pytest.mark.asyncio
async def test_agenda_first_and_real_open_keeps_remote_confirmation(tomorrow):
    app, _ = tomorrow
    engine = app.state.action_engine
    engine.catalog.execute = AsyncMock(return_value=ExecutionResult(True, "Abrí Chrome."))
    outcome = await engine.try_handle("phone", "Dime qué tengo mañana y abre Chrome", remote=True)
    assert outcome.requires_confirmation and outcome.name is ActionName.APP_OPEN
    assert "Entregar tabla" in outcome.message
    engine.catalog.execute.assert_not_awaited()
    decision = await engine.decide("phone", outcome.action_id, True)
    assert decision.message == "Abrí Chrome."
    engine.catalog.execute.assert_awaited_once()
    sent = engine.catalog.execute.await_args.args[0]
    assert sent.name is ActionName.APP_OPEN and sent.arguments["app"] == "google chrome"


@pytest.mark.asyncio
async def test_followup_with_a_date_does_not_confirm_previous_desktop_action(tomorrow):
    app, _ = tomorrow
    engine = app.state.action_engine
    engine.catalog.execute = AsyncMock()
    pending = await engine.try_handle("phone", "Abre Chrome y revisa mis pendientes de mañana", remote=True)
    assert pending.requires_confirmation
    answer = await engine.try_handle("phone", "Sí, por favor, tengo algo pendiente por mañana", remote=True)
    assert "Entregar tabla" in answer.message and not answer.requires_confirmation
    assert (await engine.decide("phone", pending.action_id, True)).status.value == "rejected"
    engine.catalog.execute.assert_not_awaited()


def test_ambient_voice_follows_up_only_on_agenda(tomorrow):
    app, org = tomorrow
    engine = app.state.action_engine
    engine.catalog.apps.find_installed_apps = Mock(return_value=())
    org.capabilities.find_games = Mock(return_value=())
    app.state.transcriber.transcribe = AsyncMock(side_effect=[
        ("Oye Jarvis, dame abriendo Rocket League y dime qué tengo mañana", "es"),
        ("Sí, por favor, tengo algo pendiente por mañana", "es"),
    ])
    with TestClient(app) as client:
        def voice():
            return client.post("/api/voice/utterance", data={"session_id": "ambient", "wake_mode": "true"},
                               files={"audio": ("voice.wav", b"fixture", "audio/wav")}).json()

        first, next_turn = voice(), voice()
        assert first["activated"] and first["action"]["details"]["agenda_status"] == "completed"
        assert next_turn["accepted"] and not next_turn["activated"]
        assert "Examen de Física" in next_turn["response"]
    org.capabilities.find_games.assert_called_once()
