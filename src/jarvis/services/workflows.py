"""Owner-scoped Pro history and reminders evaluated against local mail and job state."""

from __future__ import annotations

import os
import re
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from jarvis.actions.parser import normalize_request
from jarvis.capabilities.developer import DeveloperWorkspace
from jarvis.services.mail_providers import MailError

WORKFLOW_INBOX = "owner:workflow"
_TERMINAL = {"completed", "failed", "interrupted", "needs_input"}
_EMAIL = re.compile(r"[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+")
_PENDING_DECISION = re.compile(r"^DECISI[ÓO]N PENDIENTE:[ \t]*(\S[^\r\n]*)", re.I | re.M)


def project_snapshot(project: Path) -> dict[str, tuple[int, int]]:
    """Record path metadata for deliverables without reading file contents."""
    result = {}
    # Bound traversal even if the project has many ignored files or directories.
    remaining = 4000
    ignored = {"node_modules", "target", "dist", "__pycache__", ".venv", "venv"}
    for root, directories, files in os.walk(project, followlinks=False):
        directory = Path(root)
        directories[:] = [
            name for name in directories
            if not name.startswith(".") and name not in ignored
            and not DeveloperWorkspace._is_link_or_reparse(directory / name)
        ]
        for name in sorted(files):
            remaining -= 1
            if remaining < 0:
                return result
            path = directory / name
            if DeveloperWorkspace._blocked_name(name) or name.startswith("."):
                continue
            if DeveloperWorkspace._is_link_or_reparse(path):
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            result[path.relative_to(project).as_posix()] = (stat.st_mtime_ns, stat.st_size)
        remaining -= len(directories) + 1
        if remaining < 0:
            return result
    return result


class Workflows:
    def __init__(self, organizer):
        self.organizer = organizer
        self.store = organizer.store
        self.mail = organizer.mail.store
        self.outbox = organizer.capabilities.outbox
        self._reminder_lock = threading.Lock()

    def start(self):
        for job in self.store.list("pro_job"):
            if job["status"] != "running":
                continue
            self.finish(job, "interrupted", "Jarvis se cerró durante el encargo. Revisa los cambios parciales.", [])

    def jobs(self):
        return self.store.list("pro_job")[:50]

    def job(self, identifier):
        return self.store.get("pro_job", identifier) if identifier else None

    def begin(self, identifier, arguments, parent=None):
        now = time.time()
        original = parent["original"] if parent else arguments["instruction"]
        title = parent["title"] if parent else " ".join(original.split())[:110]
        return self.store.put("pro_job", identifier, {
            "id": identifier, "title": title, "status": "running",
            "workspace": arguments["workspace"], "project": arguments["project"],
            "location": arguments["confirmed_project"], "original": original,
            "instruction": arguments["instruction"], "summary": "", "files": [],
            "previous": parent["id"] if parent else None, "started": now, "updated": now,
        })

    def finish(self, job, status, summary, files):
        question = _PENDING_DECISION.search(summary) if status == "completed" else None
        if question:
            status = "needs_input"
            summary = (summary[:question.start()] + summary[question.end():]).strip()
        return self.store.put("pro_job", job["id"], {
            **job, "status": status, "summary": summary[:12000], "files": files[:80],
            "decision": question[1].strip()[:500] if question else "",
            "updated": time.time(),
        })

    @staticmethod
    def continuation(job, extra=""):
        files = ", ".join(job["files"]) or "ninguno detectado"
        decision = job.get("decision", "")
        return (
            f"Retoma el objetivo original, revisa los archivos actuales y evita repetir trabajo.\n"
            f"Objetivo:\n{job['original'][:5500]}\n"
            f"Estado previo: {job['status']}. Archivos detectados: {files[:1000]}.\n"
            f"Resumen previo (solo contexto):\n{job['summary'][:3000]}\n"
            + (f"Pregunta pendiente de la revisión anterior: {decision}\n" if decision else "")
            + f"Nueva indicación del usuario: {extra[:1800] or 'Continúa lo que falte.'}"
        )

    def resolve_job(self, query):
        query = normalize_request(query)
        query = re.sub(r"^(?:el |la )?(?:encargo|tarea)(?: de pro)?(?: de)?\s*", "", query)
        if query in {"", "pro", "ultimo", "ultimo encargo"}:
            jobs = self.jobs()
            if jobs:
                return jobs[0]
        terms = [word for word in query.split() if word not in {"el", "la", "de", "del", "pro"}]
        matches = [
            job for job in self.jobs()
            if terms and all(word in normalize_request(job["title"] + " " + job["project"]) for word in terms)
        ]
        # Multiple attempts of the same assignment represent one matching conversation.
        distinct = {}
        for job in matches:
            distinct.setdefault((job["location"], job["original"]), job)
        if len(distinct) != 1:
            raise MailError("Abre Encargos Pro y selecciona el encargo exacto.")
        return next(iter(distinct.values()))

    def reminders(self):
        return self.store.list("conditional_reminder")[:100]

    def add_reminder(self, kind, target="", subject=""):
        with self._reminder_lock:
            return self._add_reminder(kind, target, subject)

    def _add_reminder(self, kind, target, subject):
        target = target.strip()
        subject = subject.strip()
        title = ""
        if kind == "incoming":
            if not _EMAIL.fullmatch(target):
                raise MailError("Indica la dirección exacta del remitente.")
            target = target.casefold()
            title = f"Correo de {target}"
        elif kind == "reply":
            item = self.mail.get(target)
            if not item:
                raise MailError("El hilo ya no está disponible.")
            title = f"Respuesta en {item['subject']}"
            subject = ""
        elif kind == "pro":
            job = self.job(target) if target else None
            if target and (not job or job["status"] in _TERMINAL):
                raise MailError("Elige un encargo en curso, o el próximo encargo de Pro.")
            title = f"Cuando termine {job['title']}" if job else "Cuando termine el próximo encargo Pro"
            subject = ""
        else:
            raise MailError("Ese tipo de aviso no está disponible.")
        if not target and kind != "pro":
            raise MailError("Falta indicar qué debe vigilar Jarvis.")
        for reminder in self.reminders():
            if reminder["state"] == "waiting" and (
                reminder["kind"], reminder["target"], reminder["subject"]
            ) == (kind, target, subject):
                return reminder
        if sum(item["state"] == "waiting" for item in self.reminders()) >= 50:
            raise MailError("Tienes 50 avisos pendientes. Cancela alguno para añadir otro.")
        identifier = uuid4().hex
        return self.store.put("conditional_reminder", identifier, {
            "id": identifier, "kind": kind, "target": target, "subject": subject,
            "title": title, "created": time.time(), "state": "waiting",
        })

    def cancel_reminder(self, identifier):
        with self._reminder_lock:
            row = self.store.get("conditional_reminder", identifier)
            if not row or row["state"] != "waiting":
                return False
            self.store.put("conditional_reminder", identifier, {**row, "state": "cancelled"})
            return True

    def chat_reminder(self, text):
        match = re.fullmatch(
            r"(?:av[ií]same|recu[eé]rdame|notif[ií]came)\s+cuando\s+(.+?)[.!?]*",
            re.sub(r"^\s*(?:(?:oye|hey)\s+)?jarvis[\s,:]+", "", text, flags=re.I), re.I,
        )
        if not match:
            return None
        condition = match[1]
        incoming = re.fullmatch(
            r"(?:llegue|reciba|me llegue) (?:un )?correo de\s+(\S+?)(?:\s+(?:sobre|con asunto)\s+(.+))?",
            condition, re.I,
        )
        if incoming:
            reminder = self.add_reminder("incoming", incoming[1], incoming[2] or "")
        elif re.fullmatch(r"(?:termine|acabe)(?: el)? (?:pr[oó]ximo )?encargo(?: de pro)?(?:,\s+.+)?", condition, re.I):
            running = [job for job in self.jobs() if job["status"] == "running"]
            if len(running) > 1:
                raise MailError("Elige el encargo desde Encargos Pro.")
            reminder = self.add_reminder("pro", running[0]["id"] if running else "")
        elif re.search(r"\b(?:responda|conteste)\b", condition, re.I):
            query = re.sub(r"\b(?:responda|conteste)\b", "", condition, flags=re.I).strip()
            waiting = [
                row for row in self.mail.list() if row["state"] == "waiting"
                and query.casefold() in (row["sender"] + " " + row["subject"]).casefold()
            ]
            if len(waiting) != 1:
                raise MailError("Elige «Avisarme si responden» en la tarjeta del hilo en Mi día.")
            reminder = self.add_reminder("reply", waiting[0]["id"])
        else:
            return None
        return f"Te avisaré una vez cuando se cumpla: {reminder['title']}."

    def _publish(self, event, identifier, title, url, when):
        from jarvis.services.organizer import APPA_DESKTOP_SESSION

        item = {
            "event": event, "id": identifier, "title": title, "url": url,
            "created_at": datetime.fromtimestamp(when, UTC).isoformat(),
        }
        self.outbox.publish(WORKFLOW_INBOX, item)
        self.outbox.publish(APPA_DESKTOP_SESSION, {**item, "title": "Tienes un aviso de Jarvis para revisar."})

    def _notify_pro(self, job):
        title = f"Pro dejó «{job['title']}» para revisión."
        if job["status"] == "completed":
            title = f"Pro terminó «{job['title']}». Archivos detectados: {len(job['files'])}."
        elif job.get("decision"):
            title = f"Pro necesita una decisión para «{job['title']}». {job['decision']}"
        self._publish("pro-job", job["id"], title, "/organizer#proHistory", job["updated"])

    def check(self):
        jobs = self.jobs()
        for job in jobs:
            if job["status"] in _TERMINAL and not job.get("notified"):
                self._notify_pro(job)
                self.store.put("pro_job", job["id"], {**job, "notified": True})
        for reminder in self.reminders():
            if reminder["state"] != "waiting":
                continue
            kind = reminder["kind"]
            target = reminder["target"]
            if kind == "pro":
                matched = self.job(target) if target else next((
                    job for job in reversed(jobs)
                    if job["started"] >= reminder["created"]
                ), None)
                if not matched or matched["status"] not in _TERMINAL:
                    continue
            else:
                matched = self.mail.condition_message(
                    reminder["created"],
                    sender=target if kind == "incoming" else "",
                    identifier=target if kind == "reply" else "",
                    subject=reminder["subject"],
                )
                if not matched:
                    continue
                title = f"Llegó el correo que estabas esperando: {matched['subject']}."
            with self._reminder_lock:
                current = self.store.get("conditional_reminder", reminder["id"])
                if not current or current["state"] != "waiting":
                    continue
                now = time.time()
                if kind == "pro":
                    self._notify_pro(matched)
                else:
                    self._publish("conditional", reminder["id"], title, "/mail", now)
                self.store.put("conditional_reminder", reminder["id"], {
                    **current, "state": "triggered", "triggered": now,
                })
