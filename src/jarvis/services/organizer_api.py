from __future__ import annotations

import asyncio
import base64
import os
import subprocess
import time
from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.services.appa_desktop import appa_executable
from jarvis.capabilities.connectors import ConnectorError
from jarvis.services.delivery import DeliveryApproval, DeliveryRequest
from jarvis.services.mail_providers import MailError
from jarvis.services.organizer import (
    CalendarEventCreate,
    CalendarEventEdit,
    EventReview,
    StudyRequest,
    inbox_session,
)


class CaptureRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=2000)
    request_id: str = Field(pattern=r"^[a-zA-Z0-9-]{16,64}$")
    due_at: str | None = Field(default=None, max_length=40)


class FollowupSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool = True
    after_days: int = Field(default=3, ge=1, le=30)
    repeat_hours: int = Field(default=24, ge=24, le=720)

class ConditionalReminderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["incoming", "reply", "pro"]
    target: str = Field(default="", max_length=254)
    subject: str = Field(default="", max_length=200)


class DayMailAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=500)
    action: Literal["draft", "schedule", "snooze", "watch", "dismiss"]


class CalendarEventDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: str = Field(min_length=1, max_length=1024)
    etag: str = Field(min_length=1, max_length=500)


class FinanceTransactionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=500)
    category: Literal[
        "alimentacion",
        "transporte",
        "compras",
        "entretenimiento",
        "salud",
        "servicios",
        "educacion",
        "donaciones",
        "transferencias",
        "efectivo",
        "otros",
    ]
    included: bool = True
    merchant: str | None = Field(default=None, min_length=1, max_length=100)
    remember_merchant: bool = False


class FinanceQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    month: str = Field(default="", pattern=r"^(?:|\d{4}-(?:0[1-9]|1[0-2]))$")


class FinanceBudgetUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    category: Literal[
        "total",
        "alimentacion",
        "transporte",
        "compras",
        "entretenimiento",
        "salud",
        "servicios",
        "educacion",
        "donaciones",
        "transferencias",
        "efectivo",
        "otros",
    ]
    monthly_limit: str = Field(pattern=r"^\d{1,8}(?:[.,]\d{1,2})?$")


class FinanceProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    monthly_income: str = Field(pattern=r"^\d{1,8}(?:[.,]\d{1,2})?$")
    savings_goal: str = Field(pattern=r"^\d{1,8}(?:[.,]\d{1,2})?$")


class FinanceManualMutation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(default="", max_length=64)
    direction: Literal["expense", "income"]
    amount: str = Field(pattern=r"^\d{1,8}(?:[.,]\d{1,2})?$")
    occurred_on: date
    merchant: str = Field(min_length=1, max_length=100)
    category: Literal[
        "alimentacion",
        "transporte",
        "compras",
        "entretenimiento",
        "salud",
        "servicios",
        "educacion",
        "donaciones",
        "transferencias",
        "efectivo",
        "otros",
    ]
    note: str = Field(default="", max_length=500)


class FinanceManualDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=64)


class ReliabilitySettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resource_mode: Literal["normal", "eco"]


class SubscriptionRequest(BaseModel):
    endpoint: str = Field(max_length=2048)
    keys: dict[str, str]
    expirationTime: float | None = None


class RescheduleRequest(BaseModel):
    mode: Literal["day", "conflicts"]


class BriefSettings(BaseModel):
    enabled: bool
    time: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")


class RescheduleApproval(BaseModel):
    selected: list[str] = Field(min_length=1, max_length=8)


class JobAssociation(BaseModel):
    job_id: str = Field(pattern=r"^[a-f0-9]{32}$")


class SharedCapture(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    text: str = Field(default="", max_length=3800)
    image: str = Field(default="", max_length=2_666_668)
    destination: Literal["idea", "task", "project"]
    project_id: str = Field(default="", max_length=128)


def organizer_router(service, require_local, effective_session, web_dir):
    router = APIRouter()

    def session(request):
        # One persistent organizer inbox per authenticated device, independent of chat tabs.
        return inbox_session(effective_session(request, "organizer"))

    @router.get("/organizer")
    async def page():
        return FileResponse(web_dir / "organizer.html", headers={"Cache-Control": "no-store"})

    @router.get("/api/organizer/today")
    async def today(request: Request):
        return await asyncio.to_thread(service.today, session(request))

    @router.get("/api/organizer/overview")
    async def overview(request: Request):
        return await asyncio.to_thread(
            service.today,
            session(request),
            include_heavy=False,
        )

    @router.get("/api/organizer/inbox")
    async def inbox(
        request: Request,
        tab: Literal["tasks", "mail"] = "tasks",
        offset: int = Query(0, ge=0, le=500),
        limit: int = Query(30, ge=1, le=50),
    ):
        items = await asyncio.to_thread(service.inbox, tab, offset, limit)
        can_open_appa = (
            os.name == "nt" and service.config.safe_actions_enabled
            and not getattr(request.state, "is_remote", False)
        )
        return {**items, "can_open_appa": can_open_appa}

    @router.get("/api/organizer/changes")
    async def changes():
        return await service.changes()

    @router.get("/api/organizer/mail-review")
    async def mail_review(
        limit: int = Query(20, ge=1, le=40),
        before_received: str = Query("", max_length=80),
        before_id: str = Query("", pattern=r"^(?:[a-f0-9]{32})?$"),
    ):
        if bool(before_received) != bool(before_id):
            raise HTTPException(400, "La página de correos ya no es válida.")
        return await asyncio.to_thread(
            service.mail.store.review_page, limit, before_received, before_id,
        )

    @router.get("/api/organizer/brief")
    async def briefing():
        await service.refresh_appa(watch=True)
        return await asyncio.to_thread(service.day_assistant.briefing)

    @router.get("/api/organizer/brief/settings")
    async def brief_settings(request: Request):
        return service.store.get("brief_settings", session(request), {"enabled": False, "time": "07:00"})

    @router.put("/api/organizer/brief/settings")
    async def set_brief_settings(request: Request, settings: BriefSettings):
        key = session(request)
        if service.capabilities and settings.enabled:
            await asyncio.to_thread(service.capabilities.outbox.register, key)
        return service.store.put("brief_settings", key, settings.model_dump())

    @router.get("/api/organizer/radar/{project_id}")
    async def radar(request: Request, project_id: str):
        await service.refresh_appa(watch=True)
        try:
            return await asyncio.to_thread(service.day_assistant.radar, project_id, session(request))
        except MailError as exc:
            raise HTTPException(404, str(exc)) from None

    @router.post("/api/organizer/radar/{project_id}/jobs")
    async def link_job(project_id: str, payload: JobAssociation):
        try:
            return await asyncio.to_thread(service.day_assistant.link_job, project_id, payload.job_id)
        except MailError as exc:
            raise HTTPException(404, str(exc)) from None

    @router.post("/api/organizer/reschedule")
    async def prepare_reschedule(payload: RescheduleRequest):
        await service.refresh_appa(watch=True)
        return await asyncio.to_thread(service.day_assistant.recommend, payload.mode)

    @router.get("/api/organizer/reschedule/{identifier}")
    async def get_reschedule(identifier: str):
        plan = service.store.get("reschedule", identifier)
        if not plan:
            raise HTTPException(404, "No encontré esta propuesta.")
        return plan

    @router.post("/api/organizer/reschedule/{identifier}/approve")
    async def approve_reschedule(identifier: str, payload: RescheduleApproval):
        try:
            return await service.day_assistant.approve(identifier, payload.selected)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None
        except ConnectorError as exc:
            raise HTTPException(503, str(exc)) from None

    @router.post("/api/organizer/shared-capture")
    async def share_capture(request: Request):
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > 2_700_000:
                raise HTTPException(413, "La captura supera el límite de 2 MB.")
            body.extend(chunk)
        try:
            payload = SharedCapture.model_validate_json(body)
            return await service.day_assistant.capture(session(request), payload)
        except (MailError, ValueError) as exc:
            raise HTTPException(400, "Revisa el contenido y el destino de la captura." if isinstance(exc, ValueError) else str(exc)) from None
        except ConnectorError as exc:
            raise HTTPException(503, str(exc)) from None

    @router.get("/api/organizer/shared-capture/{identifier}/image")
    async def capture_image(request: Request, identifier: str):
        capture = service.store.get("capture", identifier)
        if not capture or (session(request) != "local:inbox" and capture["session"] != session(request)):
            raise HTTPException(404, "Captura no disponible.")
        image = service.store.get("capture_image", identifier)
        if not image:
            raise HTTPException(404, "Imagen no disponible.")
        return Response(base64.b64decode(image["base64"]), media_type=image["mime"], headers={
            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
        })

    @router.post("/api/organizer/appa-record/{kind}/{identifier}")
    async def open_appa_record(
        request: Request, kind: Literal["tasks", "projects", "calendar"], identifier: str
    ):
        require_local(request)
        if not service.config.safe_actions_enabled or not service.capabilities:
            raise HTTPException(403, "Las acciones de escritorio están desactivadas.")
        try:
            await service.capabilities.connectors.require_appa().open_record(kind, identifier)
        except ConnectorError as exc:
            raise HTTPException(503, str(exc)) from None
        return {"opened": True}

    @router.post("/api/organizer/delivery")
    async def prepare_delivery(payload: DeliveryRequest):
        if not service.delivery:
            raise HTTPException(503, "Los planes de entrega no están disponibles.")
        try:
            if payload.project_id:
                await service.refresh_appa(watch=True)
            return await asyncio.to_thread(service.delivery.prepare, payload)
        except (MailError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None

    @router.get("/api/organizer/delivery/{identifier}")
    async def delivery(identifier: str):
        result = service.store.get("delivery", identifier)
        if not result:
            raise HTTPException(404, "El plan no está disponible.")
        return result

    @router.get("/api/organizer/deliveries")
    async def deliveries():
        return {"items": service.store.list("delivery")[:25]}

    @router.post("/api/organizer/delivery/{identifier}/approve")
    async def approve_delivery(identifier: str, payload: DeliveryApproval):
        if not service.delivery:
            raise HTTPException(503, "Los planes de entrega no están disponibles.")
        try:
            if service.store.get("delivery", identifier, {}).get("state") == "review":
                await service.refresh_appa(force=True)
            return await service.delivery.approve(identifier, payload)
        except (MailError, ValueError) as exc:
            raise HTTPException(409, str(exc)) from None
        except ConnectorError as exc:
            raise HTTPException(503, str(exc)) from None

    @router.get("/api/organizer/pro-jobs")
    async def pro_jobs():
        return {"jobs": [
            {key: job[key] for key in ("id", "title", "status", "summary", "files", "updated", "decision") if key in job}
            for job in service.workflows.jobs()
        ] if service.workflows else []}

    @router.post("/api/organizer/open-appa")
    async def open_appa(request: Request):
        require_local(request)
        if os.name != "nt" or not service.config.safe_actions_enabled:
            raise HTTPException(403, "Abrir Appa desde Jarvis está desactivado.")
        executable = await asyncio.to_thread(appa_executable, service.config)
        if executable is None:
            raise HTTPException(404, "No encontré la aplicación de escritorio de Appa.")
        try:
            await asyncio.to_thread(
                subprocess.Popen, [str(executable)], cwd=executable.parent,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except OSError as exc:
            raise HTTPException(503, "Windows no pudo abrir Appa.") from exc
        return {"opened": True}

    @router.get("/api/organizer/conditions")
    async def conditions():
        return {"items": service.workflows.reminders() if service.workflows else []}

    @router.post("/api/organizer/conditions")
    async def add_condition(payload: ConditionalReminderRequest):
        if service.workflows is None:
            raise HTTPException(503, "Los avisos no están disponibles")
        try:
            return await asyncio.to_thread(
                service.workflows.add_reminder, payload.kind, payload.target, payload.subject
            )
        except MailError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.delete("/api/organizer/conditions/{identifier}")
    async def cancel_condition(identifier: str):
        if service.workflows is None or not await asyncio.to_thread(
            service.workflows.cancel_reminder, identifier
        ):
            raise HTTPException(404, "El aviso ya no está pendiente")
        return {"cancelled": True}

    @router.post("/api/organizer/focus/mail/{identifier}")
    async def focus_mail(identifier: str, payload: DayMailAction):
        try:
            if payload.action == "dismiss":
                if not await asyncio.to_thread(service.mail.store.dismiss_from_day, identifier, payload.version):
                    raise MailError("El correo cambió. Actualiza Mi día.")
                return {"dismissed": True}
            item = service.mail.store.get(identifier)
            if not item or item["version"] != payload.version or item["state"] == "resolved":
                raise MailError("El correo cambió. Actualiza Mi día antes de continuar.")
            if payload.action == "snooze":
                saved = service.mail.store.update(
                    identifier, expected_version=payload.version, snoozed_until=time.time() + 86400,
                )
                if not saved:
                    raise MailError("El correo cambió. Actualiza Mi día.")
                return {"snoozed": True}
            if payload.action == "draft":
                return await service.mail.draft(identifier, expected_version=payload.version)
            if payload.action == "watch" and service.workflows:
                return await asyncio.to_thread(service.workflows.add_reminder, "reply", identifier)
            if payload.action == "schedule":
                await asyncio.to_thread(service.proposals, [item])
                proposal = service.store.get("proposal", "mail:" + identifier)
                if not proposal or proposal["mail_version"] != payload.version or proposal["state"] != "review":
                    raise MailError("No hay una fecha pendiente de revisar para este correo")
                return {"proposal": proposal}
            raise MailError("La acción no está disponible")
        except (MailError, OSError) as exc:
            raise HTTPException(409, str(exc)) from exc
        except Exception:
            raise HTTPException(503, "Jarvis no pudo completar esta acción. Intenta de nuevo.") from None

    @router.post("/api/organizer/focus/mail/{identifier}/calendar")
    async def focus_calendar(identifier: str, payload: EventReview):
        proposal = service.store.get("proposal", "mail:" + identifier)
        if not proposal or proposal.get("mail_id") != identifier:
            raise HTTPException(404, "La propuesta de correo no está disponible")
        try:
            return await service.publish(proposal["id"], payload, first_publish_only=True)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from exc
        except Exception:
            raise HTTPException(503, "No se pudo guardar en Google Calendar. Puedes reintentar.") from None

    @router.get("/api/organizer/proposals")
    async def proposals(
        offset: int = Query(default=0, ge=0, le=10_000),
        limit: int = Query(default=6, ge=1, le=20),
    ):
        items = await asyncio.to_thread(service.proposals)
        page = items[offset : offset + limit]
        return {
            "items": page,
            "total": len(items),
            "offset": offset,
            "limit": limit,
            "has_more": offset + len(page) < len(items),
        }

    @router.post("/api/organizer/refresh")
    async def refresh(request: Request):
        await service.refresh(force=True)
        return {"refreshed": True}

    @router.get("/api/organizer/finance")
    async def finance(month: str = ""):
        try:
            return await asyncio.to_thread(service.finance.summary, month or None)
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post("/api/organizer/finance/query")
    async def finance_query(payload: FinanceQuery):
        try:
            return await asyncio.to_thread(service.finance.summary, payload.month or None)
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.put("/api/organizer/finance/budget")
    async def finance_budget(payload: FinanceBudgetUpdate):
        try:
            return await asyncio.to_thread(
                service.finance.set_budget,
                payload.category,
                payload.monthly_limit,
            )
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.put("/api/organizer/finance/profile")
    async def finance_profile(payload: FinanceProfileUpdate):
        try:
            return await asyncio.to_thread(
                service.finance.set_profile,
                **payload.model_dump(),
            )
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post("/api/organizer/finance/manual")
    async def create_finance_manual(payload: FinanceManualMutation):
        try:
            values = payload.model_dump(exclude={"version"})
            return await asyncio.to_thread(service.finance.create_manual, **values)
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.put("/api/organizer/finance/manual/{identifier}")
    async def update_finance_manual(identifier: str, payload: FinanceManualMutation):
        try:
            return await asyncio.to_thread(
                service.finance.update_manual,
                identifier,
                **payload.model_dump(),
            )
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.post("/api/organizer/finance/manual/{identifier}/delete")
    async def delete_finance_manual(identifier: str, payload: FinanceManualDelete):
        try:
            return await asyncio.to_thread(
                service.finance.delete_manual,
                identifier,
                version=payload.version,
            )
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.get("/api/organizer/finance/export.csv")
    async def finance_export(month: str = ""):
        try:
            name, content = await asyncio.to_thread(
                service.finance.csv_export,
                month or None,
            )
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None
        return Response(
            content=content,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{name}"'},
        )

    @router.patch("/api/organizer/finance/transactions/{identifier}")
    async def update_finance_transaction(identifier: str, payload: FinanceTransactionUpdate):
        try:
            return await asyncio.to_thread(
                service.finance.update,
                identifier,
                **payload.model_dump(),
            )
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.post("/api/organizer/finance/rebuild")
    async def rebuild_finance(request: Request):
        require_local(request)
        return await service.mail.rebuild_recent_archive()

    @router.post("/api/organizer/calendar/connect")
    async def connect(request: Request):
        require_local(request)
        try:
            return {"url": await service.calendar.begin_auth()}
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/api/organizer/calendar")
    async def disconnect(request: Request):
        require_local(request)
        async with service.lock, service.calendar.write_lock, service.calendar.lock:
            for account in service.calendar.store.accounts():
                service.calendar.store.disconnect(account["id"])
            service.store.replace("google_event", {})
            service.store.put("meta", "calendar_sync", {"synced": 0, "error": ""})
        return {"disconnected": True}

    @router.get("/api/organizer/calendar/events")
    async def calendar_events(start_at: str = "", end_at: str = ""):
        try:
            return service.calendar_events(start_at, end_at)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post("/api/organizer/calendar/events")
    async def create_event(payload: CalendarEventCreate):
        try:
            return await service.create_google_event(payload)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None
        except Exception:
            raise HTTPException(503, "No se pudo crear el evento en Google Calendar") from None

    @router.patch("/api/organizer/calendar/events")
    async def edit_event(request: Request, payload: CalendarEventEdit):
        try:
            return await service.edit_google_event(payload)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None
        except Exception:
            raise HTTPException(503, "No se pudo actualizar el evento en Google Calendar") from None

    @router.post("/api/organizer/calendar/events/delete")
    async def delete_event(payload: CalendarEventDelete):
        try:
            return await service.delete_google_event(payload.event_id, payload.etag)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None
        except Exception:
            raise HTTPException(503, "No se pudo eliminar el evento de Google Calendar") from None

    @router.post("/api/organizer/proposals/{identifier}/publish")
    async def publish(request: Request, identifier: str, payload: EventReview):
        require_local(request)
        try:
            return await service.publish(identifier, payload)
        except MailError as exc:
            raise HTTPException(409, str(exc)) from None
        except Exception:
            raise HTTPException(
                503, "No se pudo guardar en Google. Puedes reintentar sin duplicar el evento"
            ) from None

    @router.delete("/api/organizer/proposals/{identifier}")
    async def dismiss(request: Request, identifier: str):
        require_local(request)
        proposal = service.store.get("proposal", identifier)
        if not proposal:
            raise HTTPException(404, "Propuesta no disponible")
        service.store.put("proposal", identifier, {**proposal, "state": "dismissed"})
        return {"dismissed": True}

    @router.post("/api/organizer/study")
    async def study(request: Request, payload: StudyRequest):
        require_local(request)
        try:
            await service.refresh(force=True)
            return service.study(payload)
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post("/api/organizer/captures")
    async def capture(request: Request, payload: CaptureRequest):
        try:
            return service.capture(
                payload.text, session(request), payload.request_id, payload.due_at
            )
        except (MailError, ValueError) as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/api/organizer/captures/{identifier}")
    async def complete(request: Request, identifier: str):
        item = service.store.get("capture", identifier)
        if not item or (session(request) != "local:inbox" and item["session"] != session(request)):
            raise HTTPException(404, "Captura no disponible")
        service.store.put("capture", identifier, {**item, "done": True})
        return {"completed": True}

    @router.put("/api/organizer/followups")
    async def followups(request: Request, payload: FollowupSettings):
        require_local(request)
        return service.store.put("meta", "followups", payload.model_dump())

    @router.get("/api/organizer/push")
    async def push_status(request: Request):
        subscriptions = [
            s for s in service.store.list("subscription") if s["session"] == session(request)
        ]
        return {
            "public_key": service.push.keys()["public"],
            "subscriptions": [{"id": s["id"], "error": s["error"]} for s in subscriptions],
        }

    @router.post("/api/organizer/push")
    async def subscribe(request: Request, payload: SubscriptionRequest):
        device = getattr(request.state, "remote_device", None)
        try:
            return service.push.subscribe(
                payload.model_dump(), session(request), device.device_id if device else ""
            )
        except MailError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/api/organizer/push/{identifier}")
    async def unsubscribe(request: Request, identifier: str):
        item = service.store.get("subscription", identifier)
        if not item or item["session"] != session(request):
            raise HTTPException(404, "Suscripción no disponible")
        service.store.delete("subscription", identifier)
        return {"removed": True}

    @router.post("/api/organizer/push/test")
    async def test_push(request: Request):
        if not service.capabilities:
            raise HTTPException(503, "Activa las capacidades de Jarvis")
        key = "push-test:" + session(request)
        if service.store.seen(key, 30):
            raise HTTPException(429, "Espera 30 segundos antes de repetir la prueba")
        await service.capabilities._notify(
            session(request),
            {"event": "test", "id": str(time.time_ns()), "title": "Prueba de avisos"},
        )
        service.store.put("throttle", key, time.time())
        return {"queued": True}

    @router.post("/api/organizer/backups")
    async def backup(request: Request):
        require_local(request)
        return await asyncio.to_thread(service.recovery.backup)

    @router.get("/api/organizer/reliability")
    async def reliability(request: Request):
        require_local(request)
        return await asyncio.to_thread(service.reliability)

    @router.put("/api/organizer/reliability/settings")
    async def reliability_settings(request: Request, payload: ReliabilitySettingsUpdate):
        require_local(request)
        return service.set_resource_mode(payload.resource_mode)

    @router.post("/api/organizer/backups/{name}/verify")
    async def verify_backup(request: Request, name: str):
        require_local(request)
        try:
            return await asyncio.to_thread(service.recovery.verify, name)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    return router
