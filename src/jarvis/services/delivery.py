"""Reviewable plans whose selected records are committed together in Appa."""

import asyncio
import re
from datetime import datetime, timedelta
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field

from jarvis.services.mail_providers import MailError
from jarvis.services.organizer import TZ, StudyRequest, moment
from jarvis.actions.parser import normalize_request
from jarvis.capabilities.connectors import AppaConflict


class DeliveryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mail_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")
    title: str = Field(default="", max_length=200)
    due: str = Field(default="", max_length=80)
    project_id: str | None = Field(default=None, max_length=128)


class DeliveryApproval(BaseModel):
    model_config = ConfigDict(extra="forbid")
    slots: list[int] = Field(max_length=3)


class DeliveryPlans:
    def __init__(self, organizer):
        self.organizer = organizer
        self.store = organizer.store
        self.lock = asyncio.Lock()

    def offer(self, query, due):
        matches = self.organizer.mail.search(query, 15)
        exact = [row for row in matches if row["subject"].strip().casefold() == query.casefold()]
        if len(exact or matches) != 1:
            raise MailError("Indica el asunto exacto del correo o abre el correo en Mi día → En foco.")
        return self.prepare(DeliveryRequest(mail_id=(exact or matches)[0]["id"], due=due))

    def prepare(self, request):
        organizer = self.organizer
        mail = organizer.mail.store.get(request.mail_id) if request.mail_id else None
        if request.mail_id and not mail:
            raise MailError("El correo ya no está disponible.")
        title = request.title.strip() or (mail["subject"] if mail else "")
        if request.project_id and not any(
            project["id"] == request.project_id
            for project in self.store.get("meta", "appa", {}).get("projects", [])
        ):
            raise MailError("Elige un proyecto activo de Appa.")
        if not title:
            raise MailError("Indica el nombre de la entrega.")
        due_text = request.due.strip()
        if not due_text and mail:
            match = re.search(r"\b\d{4}-\d{2}-\d{2}\b", mail["deadline"])
            if match:
                due_text = match[0]
        if not due_text:
            raise MailError("Confirma la fecha límite de la entrega.")
        today = datetime.now(TZ).date()
        weekdays = ("lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo")
        day = normalize_request(due_text).removeprefix("el ").removeprefix("este ")
        due = (
            (today + timedelta(days=(weekdays.index(day) - today.weekday()) % 7 or 7)).isoformat()
            if day in weekdays else organizer.capabilities.parse_task_due(due_text)
        )
        raw_url = mail["url"] if mail else ""
        url = raw_url if re.match(r"^https://(?:mail\.google\.com|outlook\.(?:office\.com|office365\.com|live\.com))/", raw_url) else ""
        steps = [
            "Revisar las instrucciones y reunir los materiales.",
            f"Preparar un primer borrador de «{title[:150]}».",
            "Revisar los requisitos finales y dejar lista la entrega.",
        ]
        study_request = StudyRequest(title=title[:200], deadline=due, sessions=3)
        if study_request.deadline == today:
            blocks = []
        else:
            blocks = organizer.study(study_request, persist=False)["slots"]
        slots = [
            {"title": step[:230], "start_at": block["start_at"], "end_at": block["end_at"]}
            for step, block in zip(steps, blocks)
        ]
        identifier = uuid4().hex
        return self.store.put("delivery", identifier, {
            "id": identifier, "title": title[:200], "due": due, "steps": steps, "slots": slots,
            "project_id": request.project_id,
            "mail_id": mail["id"] if mail else None, "mail_version": mail["version"] if mail else None,
            "url": url, "state": "review",
        })

    async def approve(self, identifier, approval):
        async with self.lock:
            plan = self.store.get("delivery", identifier)
            if not plan:
                raise MailError("El plan no está disponible.")
            selected = sorted(set(approval.slots))
            if any(index < 0 or index >= len(plan["slots"]) for index in selected):
                raise MailError("Selecciona bloques del plan.")
            if plan["state"] != "review" and selected != plan["selected"]:
                raise MailError("Este plan ya tiene una selección guardada. Recupera esa misma selección.")
            if plan["state"] == "saved":
                return plan
            if plan["state"] == "review":
                if plan["mail_id"]:
                    mail = self.organizer.mail.store.get(plan["mail_id"])
                    if not mail or mail["version"] != plan["mail_version"]:
                        raise MailError("El correo cambió. Revisa una propuesta nueva.")
                existing = self.organizer.events()
                if self.store.get("meta", "appa", {}).get("error"):
                    raise MailError("Abre Appa para comprobar los horarios y guardar el plan.")
                for index in selected:
                    slot = plan["slots"][index]
                    start, end = moment(slot["start_at"]), moment(slot["end_at"])
                    if start <= datetime.now(TZ) or any(
                        start < moment(item.get("end_at") or item["start_at"])
                        and end > moment(item["start_at"])
                        for item in existing if item.get("busy", True) and item.get("start_at")
                    ):
                        raise MailError("La agenda cambió. Prepara otro plan o desmarca el bloque ocupado.")
                # Resolve connectivity before fixing the selection. Once a save is sent,
                # a lost response must be retried with exactly the same payload.
                connector = self.organizer.capabilities.connectors.require_appa()
                await connector.check_delivery()
                plan = self.store.put("delivery", identifier, {**plan, "state": "saving", "selected": selected})
            notes = "\n".join(f"{index}. {step}" for index, step in enumerate(plan["steps"], 1))
            if plan["url"]:
                notes += "\n\nCorreo original: " + plan["url"]
            description = "Preparación para " + plan["title"] + "\n" + plan["url"]
            try:
                task = {"title": plan["title"], "due": plan["due"], "notes": notes}
                if plan.get("project_id"):
                    task["project_id"] = plan["project_id"]
                result = await self.organizer.capabilities.connectors.require_appa().save_delivery(
                    identifier, task,
                    [{**plan["slots"][index], "description": description} for index in selected],
                )
            except AppaConflict:
                self.store.put("delivery", identifier, {**plan, "state": "review"})
                raise MailError("Appa detectó un conflicto. Actualiza la agenda y revisa los bloques.") from None
            return self.store.put("delivery", identifier, {**plan, "state": "saved", "result": result})
