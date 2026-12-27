from __future__ import annotations

import asyncio
import os
import time
from datetime import UTC, datetime
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi.testclient import TestClient

from jarvis.actions.models import ActionName, ActionStatus
from jarvis.config import Settings
from jarvis.capabilities.connectors import ConnectorError
from jarvis.main import create_app
from jarvis.services.organizer import APPA_DESKTOP_SESSION
from jarvis.services.preferences import Preferences
from jarvis.services.workflows import WORKFLOW_INBOX


def make_app(tmp_path):
    core = tmp_path / "Jarvis"
    projects = tmp_path / "verano_2026"
    project = projects / "Fisica"
    core.mkdir()
    project.mkdir(parents=True)
    return create_app(Settings(
        project_root=core, workspace_roots=str(projects), brain_mode="fallback",
        action_model_planning=False, safe_actions_enabled=True,
    )), project


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("remote", "request_text"),
    [
        (False, "Jarvis, ¿me puedes dar abriendo Rocket League por favor?"),
        (True, "Jarvis, ¿me puedes dar abriendo Rocket League por favor?"),
        (True, "Abre Rocket League desde Epic."),
    ],
)
async def test_reported_game_request_reaches_epic_without_model(
    tmp_path, monkeypatch, remote, request_text
):
    app, _ = make_app(tmp_path)
    engine = app.state.action_engine
    desktop = tmp_path / "Desktop"
    desktop.mkdir()
    target = "com.epicgames.launcher://apps/namespace%3Aitem%3ASugar?action=launch&silent=true"
    (desktop / "Rocket League®.url").write_text(
        f"[InternetShortcut]\nURL={target}\n", encoding="utf-8"
    )
    monkeypatch.setattr(
        "jarvis.capabilities.suite.windows_desktop_roots", lambda: (desktop,)
    )
    monkeypatch.setattr(engine.catalog.apps, "find_installed_apps", lambda _name: ())
    launch = Mock()
    monkeypatch.setattr(os, "startfile", launch, raising=False)
    planner = AsyncMock()
    monkeypatch.setattr(engine.planner, "plan", planner)

    try:
        outcome = await engine.try_handle("player", request_text, remote=remote)
        assert outcome.name is ActionName.GAME_LAUNCH
        if remote:
            assert outcome.requires_confirmation
            launch.assert_not_called()
            outcome = await engine.decide("player", outcome.action_id, True)
        assert outcome.status is ActionStatus.COMPLETED
        assert "Rocket League" in outcome.message
        launch.assert_called_once_with(target)
        planner.assert_not_awaited()
    finally:
        await engine.close()


def mail_fixture(app, *, thread="thread", version="v1", sender="Profesor <profe@example.org>", received=None):
    store = app.state.mail.store
    identifier = "test-account"
    with store.db() as db:
        db.execute(
            "INSERT OR IGNORE INTO accounts(id,provider,email) VALUES (?,?,?)",
            (identifier, "google", "owner@example.org"),
        )
    store.ingest(identifier, {
        "thread_id": thread, "version": version, "subject": "Informe de Física",
        "sender": sender, "received": received or datetime.now(UTC).isoformat(),
        "url": "https://mail.google.com/mail/u/0/#all/thread", "body": "Entrega el 2030-01-02",
    })
    return next(row for row in store.list(include_resolved=True) if row["thread_id"] == thread)


@pytest.mark.asyncio
async def test_pro_survives_client_disconnect_and_resumes_with_fresh_confirmation(tmp_path):
    app, project = make_app(tmp_path)
    engine = app.state.action_engine
    entered, finish = asyncio.Event(), asyncio.Event()

    async def coding(path, instruction):
        assert path == project
        entered.set()
        await finish.wait()
        (path / "resultado.md").write_text("Prueba", encoding="utf-8")
        return "Entregué resultado.md. Falta revisar el cálculo."

    engine.capabilities.codex_client = type("Codex", (), {"run_coding_task": staticmethod(coding)})()
    pending = await engine.try_handle("mobile", "Prepara el informe de Física", pro_project="Fisica")
    decision = asyncio.create_task(engine.decide("mobile", pending.action_id, True, "activar-pro"))
    await asyncio.wait_for(entered.wait(), 3)
    decision.cancel()
    with pytest.raises(asyncio.CancelledError):
        await decision
    workflow = engine.workflows
    assert workflow.job(pending.action_id)["status"] == "running"
    assert not engine.stop_pro("other")
    finish.set()
    await asyncio.wait_for(asyncio.shield(engine._pro_tasks["mobile"]), 3)
    job = workflow.job(pending.action_id)
    assert job["status"] == "completed"
    assert job["files"] == ["resultado.md"]
    assert "Falta revisar" in job["summary"]
    resume = await engine.try_handle("pc", "retoma el informe de Física")
    assert resume.requires_confirmation and pending.action_id != resume.action_id
    assert "resultado.md" in resume.description
    assert (await engine.decide("mobile", resume.action_id, True, "activar-pro")).status is ActionStatus.REJECTED
    assert (await engine.decide("pc", resume.action_id, True)).requires_confirmation
    await engine.close()


def test_condition_filters_old_other_sender_and_own_reply_then_notifies_once(tmp_path):
    app, _ = make_app(tmp_path)
    workflow = app.state.organizer.workflows
    original = mail_fixture(app, received="2025-01-01T00:00:00+00:00")
    reply = workflow.add_reminder("reply", original["id"])
    incoming = workflow.add_reminder("incoming", "profe@example.org", "física")
    assert workflow.add_reminder("incoming", "profe@example.org", "física")["id"] == incoming["id"]
    mail_fixture(app, version="own", sender="Owner <owner@example.org>")
    mail_fixture(app, thread="other", sender="Someone <other@example.org>")
    workflow.check()
    assert not workflow.outbox.pending(WORKFLOW_INBOX)
    time.sleep(0.002)
    mail_fixture(app, version="answer")
    workflow.check()
    workflow.check()
    assert len(workflow.outbox.pending(WORKFLOW_INBOX)) == 2
    assert all(workflow.store.get("conditional_reminder", i["id"])["state"] == "triggered" for i in [reply, incoming])


def test_recovery_and_completion_share_single_pro_notice(tmp_path):
    app, project = make_app(tmp_path)
    workflow = app.state.organizer.workflows
    rule = workflow.add_reminder("pro")
    workflow.begin("a" * 32, {
        "workspace": "verano_2026", "project": "Fisica",
        "confirmed_project": str(project), "instruction": "Informe de Física",
    })
    workflow.start()
    workflow.check()
    workflow.check()
    assert workflow.job("a" * 32)["status"] == "interrupted"
    assert workflow.store.get("conditional_reminder", rule["id"])["state"] == "triggered"
    assert len(workflow.outbox.pending(WORKFLOW_INBOX)) == 1


@pytest.mark.asyncio
async def test_decision_notice_is_private_and_reaches_push_and_appa_after_read(tmp_path):
    app, project = make_app(tmp_path)
    organizer = app.state.organizer
    workflow = organizer.workflows
    capabilities = organizer.capabilities
    capabilities.preferences.save(Preferences(quiet_start=0, quiet_end=0))
    connector = Mock(send_notification=AsyncMock())
    capabilities.connectors = Mock(require_appa=Mock(return_value=connector))
    organizer.push.send = Mock()
    organizer.store.put("subscription", "phone", {
        "id": "phone", "session": "mobile", "device": "", "since": time.time(),
        "subscription": {},
    })
    job = workflow.begin("a" * 32, {
        "workspace": "verano_2026", "project": "Fisica",
        "confirmed_project": str(project), "instruction": "Informe de Física",
    })
    question = "¿Qué datos uso para completar la tabla?"
    job = workflow.finish(job, "completed", f"Preparé la plantilla.\nDECISIÓN PENDIENTE: {question}", [])
    assert job["status"] == "needs_input" and job["decision"] == question
    assert question in workflow.continuation(job, "Usa la segunda medición")
    workflow.check()
    assert question not in capabilities.notifications(APPA_DESKTOP_SESSION)[0]["title"]
    notices = capabilities.notifications("pc", consume=True)
    assert question in notices[0]["title"]
    assert not capabilities.notifications("mobile")
    await organizer.push.deliver()
    await organizer.push.deliver()
    connector.send_notification.assert_awaited_once()
    organizer.push.send.assert_called_once()
    assert question not in str(connector.send_notification.call_args)
    assert question not in str(organizer.push.send.call_args)
    assert organizer.push.send.call_args.args[1]["url"] == "/organizer#proHistory"


def test_mail_review_pages_and_dismisses_only_the_local_version(tmp_path):
    app, _ = make_app(tmp_path)
    store = app.state.mail.store
    items = [
        mail_fixture(app, thread=f"mail-{index}", received="2026-12-25T17:00:00+00:00")
        for index in range(5)
    ]
    first_id = max(item["id"] for item in items)
    with TestClient(app) as client:
        endpoint = "/api/organizer/mail-review"
        first = client.get(endpoint, params={"limit": 2}).json()
        assert first["items"][0]["id"] == first_id
        assert set(first["items"][0]) == {"id", "version", "subject", "sender", "received"}
        marker = first["next"]
        dismiss = f"/api/organizer/focus/mail/{first_id}"
        assert client.post(dismiss, json={"action": "dismiss", "version": "old"}).status_code == 409
        assert client.post(dismiss, json={"action": "dismiss", "version": "v1"}).json()["dismissed"]
        revision = store.revision()
        assert client.post(dismiss, json={"action": "dismiss", "version": "v1"}).json()["dismissed"]
        assert store.revision() == revision
        assert store.get(first_id)["state"] == "review"
        assert client.get(f"/api/mail/items/{first_id}").status_code == 200
        assert first_id not in {item["id"] for item in client.get(endpoint).json()["items"]}
        second = client.get(endpoint, params={
            "limit": 2, "before_received": marker["received"], "before_id": marker["id"],
        }).json()
        assert len(second["items"]) == 2
        assert {item["id"] for item in first["items"]}.isdisjoint(item["id"] for item in second["items"])
        dismissed = next(item for item in items if item["id"] == first_id)
        updated = mail_fixture(
            app, thread=dismissed["thread_id"], version="v2", received="2026-12-26T17:00:00+00:00",
        )
        assert updated["id"] == first_id
        assert client.get(endpoint).json()["items"][0]["version"] == "v2"
        assert client.get(endpoint, params={"limit": 41}).status_code == 422
        assert client.get(endpoint, params={"before_id": first_id}).status_code == 400


def test_focus_actions_draft_review_calendar_and_snooze(tmp_path):
    app, _ = make_app(tmp_path)
    mail = mail_fixture(app)
    store = app.state.mail.store
    store.update(mail["id"], deadline="2030-01-02", priority="high")
    app.state.mail._generate = AsyncMock(return_value="Borrador revisable")
    calendar = app.state.organizer.calendar
    calendar.publish = AsyncMock(return_value={
        "calendar_id": "calendar", "id": "event", "etag": "revision",
        "url": "https://calendar.google.com/",
    })
    endpoint = f"/api/organizer/focus/mail/{mail['id']}"
    with TestClient(app) as client:
        overview = client.get("/api/organizer/overview").json()
        assert overview["priorities"][0]["can_schedule"]
        assert client.post(endpoint, json={"action": "draft", "version": "bad"}).status_code == 409
        assert client.post(endpoint, json={"action": "draft", "version": "v1"}).json()["draft"] == "Borrador revisable"
        result = client.post(endpoint, json={"action": "schedule", "version": "v1"}).json()["proposal"]
        calendar.publish.assert_not_awaited()
        event = {k: result[k] for k in ("title", "start_at", "end_at", "all_day", "reminders", "revision")}
        assert client.post(endpoint + "/calendar", json=event).status_code == 200
        calendar.publish.assert_awaited_once()
        assert not client.get("/api/organizer/overview").json()["priorities"][0]["can_schedule"]
        assert client.post(endpoint, json={"action": "snooze", "version": "v1"}).status_code == 200
        priorities = client.get("/api/organizer/overview").json()["priorities"]
        assert all(item.get("mail_id") != mail["id"] for item in priorities)
        assert any(item["source"] == "Google Calendar" for item in priorities)


def test_chat_registers_reminder_and_can_cancel_it_from_mi_dia(tmp_path):
    app, _ = make_app(tmp_path)
    with TestClient(app) as client:
        response = client.post("/api/chat", json={
            "session_id": "pc", "message": "Oye Jarvis, avísame cuando llegue un correo de profe@example.org.",
        })
        assert response.json()["action"]["status"] == "completed"
        reminder = client.get("/api/organizer/conditions").json()["items"][0]
        assert reminder["target"] == "profe@example.org"
        assert client.delete(f"/api/organizer/conditions/{reminder['id']}").status_code == 200
        assert client.get("/api/organizer/conditions").json()["items"][0]["state"] == "cancelled"


def test_focus_read_and_dismiss_leave_mail_and_draft_available(tmp_path):
    app, _ = make_app(tmp_path)
    mail = mail_fixture(app, received="2029-01-01T00:00:00+00:00")
    store = app.state.mail.store
    store.update(mail["id"], state="reply", draft="Respuesta sin enviar")
    app.state.organizer.refresh = AsyncMock()
    with TestClient(app) as client:
        endpoint = f"/api/organizer/focus/mail/{mail['id']}"
        detail_url = f"/api/mail/items/{mail['id']}"
        detail = client.get(detail_url).json()
        assert detail["subject"] == mail["subject"]
        assert detail["body"] == "Entrega el 2030-01-02"
        assert "draft" not in detail
        before = client.get("/api/organizer/overview").json()
        assert before["priorities"][0]["mail_id"] == mail["id"]
        assert client.post(endpoint, json={"action": "dismiss", "version": "old"}).status_code == 409
        assert client.post(endpoint, json={"action": "dismiss", "version": "v1"}).json() == {"dismissed": True}
        overview = client.get("/api/organizer/overview").json()
        assert not overview["priorities"]
        assert overview["mail"][0]["state"] == "reply"
        assert overview["mail"][0]["draft"] == "Respuesta sin enviar"
        assert client.get(detail_url).json() == detail
        mail_fixture(app, version="v2", received="2029-01-02T00:00:00+00:00")
        store.update(mail["id"], priority="high")
        assert client.get("/api/organizer/overview").json()["priorities"][0]["version"] == "v2"
        assert client.get("/api/mail/items/missing").status_code == 404


def test_inbox_counts_and_pages_use_pending_items_with_task_details(tmp_path):
    app, _ = make_app(tmp_path)
    organizer = app.state.organizer
    organizer.refresh = AsyncMock()
    organizer.store.put("meta", "appa", {
        "tasks": [
            {"id": "completed", "title": "Hecha", "completed": True},
            {"id": "report", "title": "Informe", "notes": "Notas del informe", "due": "2030-01-02", "priority": "alta", "completed": False},
            {"id": "reading", "title": "Lectura", "notes": "", "due": None, "completed": False},
        ], "events": [], "synced": 0,
    })
    mail = mail_fixture(app)
    app.state.mail.store.update(mail["id"], priority="high")
    with TestClient(app) as client:
        overview = client.get("/api/organizer/overview").json()
        assert overview["inbox_counts"] == {"tasks": 2, "mail": 1}
        assert any(item.get("task_id") == "report" for item in overview["priorities"])
        tasks = client.get("/api/organizer/inbox?tab=tasks&limit=1").json()
        assert tasks["total"] == 2
        assert [item["id"] for item in tasks["items"]] == ["report"]
        assert tasks["items"][0]["notes"] == "Notas del informe"
        assert tasks["items"][0]["due_date"] == "2030-01-02"
        assert client.get("/api/organizer/inbox?tab=tasks&offset=1").json()["items"][0]["id"] == "reading"
        messages = client.get("/api/organizer/inbox?tab=mail").json()
        assert messages["total"] == 1
        assert messages["items"][0]["id"] == mail["id"]
        assert "body" not in messages["items"][0]


@pytest.mark.asyncio
async def test_appa_snapshots_follow_tasks_projects_and_events_keep_last_good_data(tmp_path):
    app, _ = make_app(tmp_path)
    organizer = app.state.organizer
    connector = Mock(
        revision=AsyncMock(side_effect=[1, 1, 1, 2, 3, 3, 3, ConnectorError("offline")]),
        list_tasks=AsyncMock(side_effect=[[Mock(as_dict=lambda: {"id":"t","title":"Tarea", "due":None})], [], []]),
        list_calendar=AsyncMock(side_effect=[[Mock(as_dict=lambda: {"id":"e","title":"Evento"})], [], [Mock(as_dict=lambda: {"id":"e","title":"Editado"})]]),
        list_projects=AsyncMock(side_effect=[[Mock(as_dict=lambda: {"id":"p","name":"Proyecto"})], [], [Mock(as_dict=lambda: {"id":"p","name":"Proyecto nuevo"})]]),
    )
    organizer.capabilities.connectors = Mock(require_appa=Mock(return_value=connector))
    await organizer.refresh_appa()
    version = organizer.store.revision()
    await organizer.refresh_appa()
    assert connector.list_tasks.await_count == 1
    await organizer.refresh_appa()
    assert organizer.store.revision() == version
    assert organizer.store.get("meta", "appa")["tasks"][0]["id"] == "t"
    await organizer.refresh_appa()
    cached = organizer.store.get("meta", "appa")
    assert not cached["tasks"]
    assert cached["events"][0] == {"id": "e", "title": "Editado"}
    assert cached["projects"][0] == {"id": "p", "name": "Proyecto nuevo"}
    await organizer.refresh_appa()
    offline = organizer.store.get("meta", "appa")
    assert offline["error"] and offline["projects"] == cached["projects"]
    assert offline["events"] == cached["events"]


@pytest.mark.asyncio
async def test_delivery_retries_same_selection_after_lost_response(tmp_path):
    from datetime import timedelta
    from jarvis.services.delivery import DeliveryApproval, DeliveryRequest
    from jarvis.services.organizer import TZ
    from jarvis.services.mail_providers import MailError

    app, _ = make_app(tmp_path)
    organizer = app.state.organizer
    mail = mail_fixture(app)
    date = (datetime.now(TZ).date() + timedelta(days=8)).isoformat()
    app.state.mail.store.update(mail["id"], deadline=date)
    result = {"task": {"id": "task-1"}, "event_ids": ["event-1"]}
    connector = Mock(check_delivery=AsyncMock(), save_delivery=AsyncMock(side_effect=[ConnectorError("timeout"), result]))
    organizer.capabilities.connectors = Mock(require_appa=Mock(return_value=connector))
    plan = organizer.delivery.prepare(DeliveryRequest(mail_id=mail["id"], due=date))
    assert len(plan["slots"]) == 3
    assert not organizer.store.list("proposal")
    approval = DeliveryApproval(slots=[0])
    with pytest.raises(ConnectorError):
        await organizer.delivery.approve(plan["id"], approval)
    assert organizer.store.get("delivery", plan["id"])["state"] == "saving"
    with pytest.raises(MailError):
        await organizer.delivery.approve(plan["id"], DeliveryApproval(slots=[1]))
    saved = await organizer.delivery.approve(plan["id"], approval)
    assert saved["result"] == result
    one, two = connector.save_delivery.await_args_list
    assert one == two and mail["url"] in one.args[1]["notes"]
    assert await organizer.delivery.approve(plan["id"], approval) == saved
    assert connector.save_delivery.await_count == 2
