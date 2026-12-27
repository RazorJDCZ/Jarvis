"""Read the shared agenda and prepare changes for explicit review."""

import asyncio
import base64
import binascii
import re
import time
from datetime import datetime, timedelta
from threading import Lock
from uuid import uuid4

from jarvis.actions.parser import normalize_request
from jarvis.capabilities.connectors import AppaConflict
from jarvis.services.mail import MailError
from jarvis.services.organizer import TZ, date_suggestion, inbox_session, moment


def interval(event):
    try:
        start = moment(event["start_at"])
        end = moment(event.get("end_at") or event["start_at"])
    except (KeyError, TypeError, ValueError):
        return None
    return start, end if end > start else start + timedelta(minutes=1)


def overlaps(a, b):
    return a[0] < b[1] and b[0] < a[1]


def command_intent(text):
    command = re.sub(r"[^\w\s-]", " ", normalize_request(text)).split()
    while command and command[0] in {"oye", "jarvis", "jerbys", "ve", "veras", "nano", "broder", "chuta"}:
        command.pop(0)
    request = re.sub(r"\s+(?:por favor|porfa|de ley)$", "", " ".join(command))
    request = re.sub(r"^(?:si(?: por favor| porfa)?|dale|claro)\s+", "", request)
    agenda = re.fullmatch(
        r"(?:(?:dime|decirme|revisa|revisame|muestra|muestrame|dame viendo) )?(?:si )?"
        r"(?:que (?:no mas |nomas )?(?:tengo(?: que saber)?|hay|me toca)|"
        r"que (?:pendientes|tareas|eventos|compromisos)(?: tengo| hay)?|"
        r"tengo (?:algo pendiente|algun pendiente|pendientes|alguna cosa)|"
        r"(?:mis |los )?(?:pendientes|tareas|eventos|compromisos|agenda|resumen))"
        r"(?: (?:para|de|por))? (hoy|manana)"
        r"(?: si (?:tengo|hay) (?:algo pendiente|algun pendiente|pendientes))?",
        request,
    )
    if re.fullmatch(
        r"(?:antes de salir(?: de casa)? )?(?:(?:dame (?:viendo )?|dime )?(?:un |el |mi )?"
        r"resumen (?:de hoy|del dia|antes de salir(?: de casa)?)|"
        r"como (?:pinta|va|esta) mi dia|(?:dame viendo )?que tengo (?:para )?hoy)"
        r"(?: antes de salir(?: de casa)?)?", request
    ):
        return "brief", ""
    if agenda:
        return "agenda", agenda[1]
    match = re.fullmatch(
        r"(?:que (?:me )?falta para (?:entregar|terminar)|como va (?:el proyecto|la entrega)(?: de)?|"
        r"(?:dame (?:viendo )?el )?radar (?:del proyecto|de)) (.+)", request,
    )
    if match:
        return "radar", match[1].removeprefix("el proyecto ").removeprefix("la entrega de ")
    if re.fullmatch(
        r"(?:hoy no alcanzo(?: (?:a hacer todo|con todo|a estudiar))?(?: (?:reacomoda|reorganiza|reprograma)"
        r" (?:lo pendiente|mis bloques|mi dia))?|"
        r"se me cruzo (?:la|una) (?:clase|reunion)(?: (?:me puedes|puedes) mover (?:el bloque|mis bloques|lo pendiente))?|"
        r"(?:dame viendo donde muevo|reacomoda|reorganiza|reprograma) (?:mis bloques|lo pendiente)(?: de hoy)?)",
        request,
    ):
        return "replan", "conflicts" if request.startswith("se me cruzo") else "day"
    return None


class DayAssistant:
    def __init__(self, organizer):
        self.organizer = organizer
        self.store = organizer.store
        self.approval_lock = asyncio.Lock()
        self.capture_lock = asyncio.Lock()
        self.brief_lock = Lock()

    def track_changes(self):
        now = datetime.now(TZ)
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        with self.brief_lock:
            self._changes([(item, span) for item in self.organizer.events()
                           if (span := interval(item)) and overlaps(span, (start, start + timedelta(days=1)))], start)

    async def notify_brief(self, now, sessions):
        for session in sessions:
            settings = self.store.get("brief_settings", session, {})
            if not settings.get("enabled"):
                continue
            hour, minute = map(int, settings["time"].split(":"))
            scheduled = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if not scheduled <= now < scheduled + timedelta(minutes=20):
                continue
            identifier = "brief:" + now.date().isoformat()
            if self.store.get("brief_delivered", session) == identifier:
                continue
            await self.organizer.capabilities._notify(session, {
                "event": "daily-briefing", "id": identifier,
                "title": "Tu resumen de hoy está listo", "url": "/organizer?brief=1",
            })
            self.store.put("brief_delivered", session, identifier)

    def briefing(self):
        now = datetime.now(TZ)
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        end = start + timedelta(days=1)
        data = self.organizer.today(include_heavy=False)
        agenda = [(item, span) for item in self.organizer.events()
                  if (span := interval(item)) and overlaps(span, (start, end))]
        agenda.sort(key=lambda pair: pair[1][0])
        future = [item for item, span in agenda if span[1] > now]
        due = [item for item in data["tasks"] if item.get("due") and item["due"][:10] <= start.date().isoformat()]
        tasks_by_id = {item["id"]: item for item in self.appa().get("tasks", [])}
        mail = self.organizer.mail.store.list()
        urgent = []
        for item in mail:
            if item["focus_dismissed"] or item["state"] == "resolved":
                continue
            task = tasks_by_id.get(item.get("task_id"), {})
            deadline = date_suggestion(item["deadline"], item["received"])[0] if item["deadline"] else ""
            if (item["priority"] == "high" or item["state"] == "reply" or deadline[:10] == start.date().isoformat()
                    or (not task.get("completed") and task.get("due", "") == start.date().isoformat())):
                urgent.append(item)
        conflicts = []
        timed = [(item, span) for item, span in agenda
                 if item.get("busy", True) and not item.get("all_day") and span[1] > now]
        for index, (item, span) in enumerate(timed):
            for other, other_span in timed[index + 1:]:
                if other_span[0] >= span[1]:
                    break
                conflicts.append([item["title"], other["title"]])
        with self.brief_lock:
            changes = self._changes(agenda, start)
        return {
            "date": start.date().isoformat(), "events": future[:8], "tasks": due[:8],
            "mail": [{key: item[key] for key in ("id", "subject", "state")} for item in urgent[:5]],
            "conflicts": conflicts[:5], "calendar": data["calendar"], "appa": data["appa"],
            "changes": changes,
        }

    def agenda(self, day):
        now = datetime.now(TZ)
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        if day == "manana":
            start += timedelta(days=1)
        date = start.date().isoformat()
        until = start + timedelta(days=1)
        cached = self.appa()
        events = [
            (span[0], item) for item in self.organizer.events()
            if (span := interval(item)) and overlaps(span, (start, until))
            and (day == "manana" or span[1] > now)
        ]
        events.sort(key=lambda entry: entry[0])
        tasks = [
            item["title"] for item in self.organizer._pending_tasks({"tasks": cached.get("tasks", [])})
            if (item.get("due") or "")[:10] == date
        ]
        mail = []
        for item in self.organizer.mail.store.list():
            if item["focus_dismissed"] or not item["deadline"]:
                continue
            deadline = date_suggestion(item["deadline"], item["received"])[0]
            if deadline[:10] == date:
                mail.append(item["subject"])
        calendar = self.organizer.calendar.status()
        sections = []
        for label, values in (
            ("Agenda", [self._label_event(start_at, item) for start_at, item in events]),
            ("Tareas con fecha", tasks),
            ("Correos con plazo", mail),
        ):
            if values:
                listing = ", ".join(values[:5])
                if len(values) > 5:
                    listing += f" y {len(values) - 5} más"
                sections.append(f"{label}: {listing}")
        label = "mañana" if day == "manana" else "hoy"
        answer = f"Para {label}, " + ". ".join(sections) + "." if sections else (
            f"No veo compromisos ni pendientes con fecha para {label} en los datos disponibles."
        )
        missing = []
        if cached.get("error") or not cached.get("synced"):
            missing.append("Appa")
        if calendar.get("error") or not calendar.get("accounts") or not calendar.get("synced"):
            missing.append("Google Calendar")
        if missing:
            answer += " Falta verificar la conexión con " + " y ".join(missing) + "."
        return answer

    @staticmethod
    def _label_event(start, event):
        if event.get("all_day") or len(event["start_at"]) == 10:
            return event["title"] + " (todo el día)"
        return event["title"] + " a las " + start.astimezone(TZ).strftime("%H:%M")

    def _changes(self, agenda, start):
        identifier = start.date().isoformat()
        status = self.organizer.calendar.status()
        cached = self.appa()
        messages = []
        for source, version, ready in (
            ("Appa", cached.get("revision"), cached.get("synced") and not cached.get("error")),
            ("Google", status.get("synced"), status.get("accounts") and not status.get("error")),
        ):
            key = "brief:" + source
            old = self.store.get("meta", key, {})
            if ready and version is not None:
                current = {
                    item["id"]: [item["title"], span[0].isoformat(), span[1].isoformat()]
                    for item, span in agenda if (item.get("source") == "Appa") == (source == "Appa")
                }
                if old.get("date") != identifier:
                    old = {"date": identifier, "events": current, "messages": []}
                elif old["events"] != current:
                    changes = [
                        ("Se agregó " if event_id not in old["events"] else "Cambió ") + values[0]
                        for event_id, values in current.items() if values != old["events"].get(event_id)
                    ]
                    changes.extend("Salió de la agenda de hoy: " + values[0]
                                   for event_id, values in old["events"].items() if event_id not in current)
                    old = {**old, "events": current, "messages": (changes + old["messages"])[:5]}
                if self.store.get("meta", key) != old:
                    self.store.put("meta", key, old)
            if old.get("date") == identifier:
                messages.extend(old["messages"])
        return messages[:5]

    def appa(self):
        return self.store.get("meta", "appa", {})

    def radar(self, project_ref, session="default"):
        cached = self.appa()
        projects = cached.get("projects", [])
        query = normalize_request(project_ref)
        matches = [item for item in projects if item["id"] == project_ref or normalize_request(item["name"]) == query]
        if not matches and query:
            matches = [item for item in projects if set(query.split()) <= set(normalize_request(item["name"]).split())]
        if len(matches) != 1:
            if matches:
                raise MailError("Encontré varios proyectos: " + ", ".join(item["name"] for item in matches[:6]) + ". Dime cuál.")
            raise MailError("No encontré ese proyecto en Appa. Revisa el nombre o abre Appa para sincronizar.")
        project = matches[0]
        tasks = [item for item in cached.get("tasks", []) if item.get("project_id") == project["id"]]
        ids = {item["id"] for item in tasks}
        deliveries = [item for item in self.store.list("delivery")
                      if (item.get("result") or {}).get("task", {}).get("id") in ids]
        mail_ids = {item["mail_id"] for item in deliveries if item.get("mail_id")}
        mail = [item for item in self.organizer.mail.store.list()
                if item.get("task_id") in ids or item["id"] in mail_ids]
        jobs = self.organizer.workflows.jobs() if self.organizer.workflows else []
        links = self.store.list("project_job")
        job_ids = {item["job_id"] for item in links if item["project_id"] == project["id"]}
        pending = sorted((item for item in tasks if not item["completed"]), key=lambda item: (item.get("due") or "9999", item.get("priority") != "alta"))
        capture_scope = inbox_session(session)
        return {
            "project": project, "tasks": pending[:40], "completed": len(tasks) - len(pending),
            "mail": [{key: item[key] for key in ("id", "subject", "state")} for item in mail[:20]],
            "blocks": [item for item in cached.get("events", []) if item.get("source_id") in ids][:30],
            "jobs": [{key: item[key] for key in ("id", "title", "status")} for item in jobs if item["id"] in job_ids],
            "available_jobs": [{"id": item["id"], "title": item["title"], "project": item["project"]}
                               for item in jobs if item["id"] not in job_ids][:30],
            "captures": [{key: item[key] for key in ("id", "text", "image")}
                         for item in self.store.list("capture") if item.get("project_id") == project["id"]
                         and (capture_scope == "local:inbox" or item["session"] == capture_scope)][:20],
            "error": cached.get("error", ""),
        }

    def link_job(self, project_id, job_id):
        project = self.radar(project_id)["project"]
        job = self.organizer.workflows.job(job_id) if self.organizer.workflows else None
        if not job or project["id"] != project_id:
            raise MailError("El proyecto o el encargo ya no está disponible.")
        return self.store.put("project_job", job_id, {"project_id": project_id, "job_id": job_id})

    def recommend(self, mode):
        now = datetime.now(TZ)
        day = now.replace(hour=0, minute=0, second=0, microsecond=0)
        cache = self.appa()
        if cache.get("error") or not cache.get("synced"):
            return {"moves": [], "unplaced": [], "warning": "Abre Appa para actualizar la agenda antes de reacomodar bloques."}
        deliveries = {
            event_id: plan["due"] for plan in self.store.list("delivery") if plan["state"] == "saved"
            for event_id in plan["result"]["event_ids"]
        }
        events = [(item, span) for item in self.organizer.events()
                  if item.get("busy", True) and (span := interval(item)) and span[1] > now]
        moves, unplaced = [], []
        for item, span in sorted(events, key=lambda event: event[1][0]):
            if item.get("source") != "Appa" or item["id"] not in deliveries or not item.get("updated_at"):
                continue
            if span[0] <= now or (mode == "day" and span[0] >= day + timedelta(days=1)):
                continue
            if mode == "conflicts" and not any(other["id"] != item["id"] and overlaps(span, other_span)
                                               for other, other_span in events):
                continue
            duration = span[1] - span[0]
            deadline = datetime.fromisoformat(deliveries[item["id"]]).replace(tzinfo=TZ)
            slot = self._open_slot(day + timedelta(days=mode == "day"), min(day + timedelta(days=8), deadline),
                                   now, duration, [when for _, when in events] + [interval(move) for move in moves])
            if slot:
                moves.append({
                    "id": item["id"], "title": item["title"], "previous": item["start_at"],
                    "expected_updated_at": item["updated_at"], "start_at": slot.isoformat(),
                    "end_at": (slot + duration).isoformat(), "due": deliveries[item["id"]],
                })
            else:
                unplaced.append(item["title"])
            if len(moves) + len(unplaced) >= 8:
                break
        result = {"id": uuid4().hex, "mode": mode, "moves": moves, "unplaced": unplaced,
                  "state": "review", "created": time.time()}
        if moves:
            self.store.put("reschedule", result["id"], result)
        return result

    @staticmethod
    def _open_slot(day, cutoff, now, duration, busy):
        while day < cutoff:
            candidate = day.replace(hour=8)
            while candidate + duration <= day.replace(hour=20):
                if candidate > now + timedelta(minutes=15) and all(
                    not overlaps((candidate, candidate + duration), block) for block in busy
                ):
                    return candidate
                candidate += timedelta(minutes=15)
            day += timedelta(days=1)
        return None

    async def approve(self, identifier, selected):
        async with self.approval_lock:
            plan = self.store.get("reschedule", identifier)
            if not plan:
                raise MailError("La propuesta ya no está disponible.")
            selected = sorted(set(selected))
            if not selected or not set(selected) <= {move["id"] for move in plan["moves"]}:
                raise MailError("Selecciona al menos un bloque de esta propuesta.")
            if plan["state"] != "review" and plan["selected"] != selected:
                raise MailError("Recupera la misma selección que aprobaste inicialmente.")
            if plan["state"] == "saved":
                return plan
            connector = self.organizer.capabilities.connectors.require_appa()
            moves = [move for move in plan["moves"] if move["id"] in selected]
            if plan["state"] == "review":
                await connector.check_reschedule()
                await self.organizer.refresh(force=True)
                calendar = self.organizer.calendar.status()
                if calendar["accounts"] and (calendar["error"] or not calendar["synced"]):
                    raise MailError("No pude comprobar Google Calendar. Actualiza la conexión antes de guardar.")
                events = self.organizer.events()
                current = {item["id"]: item for item in events if item["source"] == "Appa"}
                if time.time() - plan["created"] > 86400 or self.appa().get("error") or any(
                    current.get(move["id"], {}).get("updated_at") != move["expected_updated_at"]
                    or moment(move["start_at"]) <= datetime.now(TZ)
                    or any(item["id"] not in selected and item.get("busy", True)
                           and (span := interval(item)) and overlaps(interval(move), span) for item in events)
                    for move in moves
                ):
                    raise MailError("La agenda cambió. Genera una propuesta nueva.")
                plan = self.store.put("reschedule", identifier, {**plan, "state": "saving", "selected": selected})
            try:
                result = await connector.reschedule(identifier, [
                    {key: move[key] for key in ("id", "expected_updated_at", "start_at", "end_at")}
                    for move in moves
                ])
            except AppaConflict as exc:
                self.store.put("reschedule", identifier, {**plan, "state": "review"})
                raise MailError("Appa detectó un cambio de horario. Genera una propuesta nueva.") from exc
            saved = self.store.put("reschedule", identifier, {**plan, "state": "saved", "result": result})
            await self.organizer.refresh_appa(force=True)
            return saved

    async def capture(self, session, payload):
        session = inbox_session(session)
        key = session + ":" + payload.request_id
        async with self.capture_lock:
            old = self.store.get("capture", key)
            if old and not old.get("pending"):
                return old
            if old:
                entry = old
                if payload.destination != entry["destination"] or payload.text.strip() not in {entry["text"], ""}:
                    raise MailError("Esta captura ya tiene una tarea pendiente de sincronizar. Reintenta el mismo guardado.")
            else:
                text = payload.text.strip()
                if not text and not payload.image:
                    raise MailError("Comparte texto, un enlace o una captura de pantalla.")
                if payload.destination == "project":
                    radar = self.radar(payload.project_id, session)
                    if radar["project"]["id"] != payload.project_id:
                        raise MailError("Elige un proyecto de Appa.")
                image = self._image_content(payload.image) if payload.image else None
                if image:
                    self.store.put("capture_image", key, image)
                entry = self.store.put("capture", key, {
                    "id": key, "session": session, "text": text or "Captura de pantalla",
                    "created": time.time(), "due_at": None, "done": False,
                    "image": bool(image), "destination": payload.destination,
                    "project_id": payload.project_id if payload.destination == "project" else None,
                    "pending": payload.destination == "task",
                })
            if entry["pending"]:
                connector = self.organizer.capabilities.connectors.require_appa()
                task = await connector.create_task(
                    session, entry["text"].splitlines()[0][:200], notes=entry["text"],
                    request_id=payload.request_id,
                )
                entry = self.store.put("capture", key, {**entry, "pending": False, "task_id": task.task_id})
                await self.organizer.refresh_appa(force=True)
            return entry

    @staticmethod
    def _image_content(value):
        try:
            raw = base64.b64decode(value, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise MailError("La imagen compartida no es válida.") from exc
        if len(raw) > 2_000_000:
            raise MailError("La captura supera el límite de 2 MB.")
        if raw.startswith(b"\x89PNG\r\n\x1a\n") and raw.endswith(b"IEND\xaeB\x60\x82"):
            mime = "image/png"
        elif raw.startswith(b"\xff\xd8\xff") and raw.endswith(b"\xff\xd9"):
            mime = "image/jpeg"
        elif raw.startswith(b"RIFF") and raw[8:12] == b"WEBP" and int.from_bytes(raw[4:8], "little") + 8 == len(raw):
            mime = "image/webp"
        else:
            raise MailError("La captura debe estar en PNG, JPEG o WebP.")
        return {"mime": mime, "base64": value}
