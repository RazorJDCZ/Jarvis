"""Aggregate service usage. No request bodies, identifiers or account credentials are stored."""

from __future__ import annotations

import asyncio
import logging
import math
import sqlite3
import threading
import time
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx

_TZ = ZoneInfo("America/Guayaquil")
_LOG = logging.getLogger(__name__)
_RETENTION_DAYS = 90
_SERVICES = (
    (
        "codex",
        "Codex",
        "IA",
        {
            "turns": "Turnos",
            "total_tokens": "Tokens totales",
            "input_tokens": "Entrada",
            "cached_input_tokens": "Entrada en caché",
            "output_tokens": "Salida",
        },
    ),
    (
        "elevenlabs",
        "ElevenLabs",
        "Voz",
        {
            "requests": "Solicitudes de voz",
            "characters": "Caracteres enviados",
            "cached": "Audios reutilizados",
            "limited": "Límites recibidos",
        },
    ),
    ("gmail", "Gmail", "Conectado", {}),
    ("calendar", "Google Calendar", "Conectado", {}),
    ("outlook", "Outlook", "Conectado", {}),
    ("spotify", "Spotify", "Conectado", {}),
    ("weather", "Open-Meteo", "Conectado", {}),
    ("wikipedia", "Wikipedia", "Conectado", {}),
    ("push", "Notificaciones push", "Conectado", {}),
    ("appa", "Puente con Appa", "Ecosistema", {}),
    ("tailscale", "Tailscale", "Ecosistema", {"commands": "Interacciones remotas"}),
    ("whisper", "Whisper", "Local", {"transcriptions": "Transcripciones"}),
    (
        "voice_local",
        "Kokoro / Piper",
        "Local",
        {
            "generations": "Audios",
            "characters": "Caracteres leídos",
        },
    ),
    ("ollama", "Ollama", "Local", {"embeddings": "Lotes de búsqueda semántica"}),
    ("engine", "Motor de acciones", "Local", {"responses": "Respuestas del motor"}),
)
_REQUEST_METRICS = {"requests": "Solicitudes", "limited": "Límites recibidos"}
_METRICS = {key: fields or _REQUEST_METRICS for key, _, _, fields in _SERVICES}
_HOST_SERVICES = {
    "gmail.googleapis.com": "gmail",
    "oauth2.googleapis.com": "gmail",
    "graph.microsoft.com": "outlook",
    "login.microsoftonline.com": "outlook",
    "api.open-meteo.com": "weather",
    "geocoding-api.open-meteo.com": "weather",
    "es.wikipedia.org": "wikipedia",
}


class ServiceUsage:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._pending: Counter[tuple[str, str, str]] = Counter()
        self._lock = threading.Lock()
        self._flush_lock = asyncio.Lock()
        self._database_ready = False

    def add(self, service: str, **values: int) -> None:
        date = datetime.now(_TZ).date().isoformat()
        with self._lock:
            for metric, value in values.items():
                if metric in _METRICS[service] and type(value) is int and 0 < value < 10**12:
                    self._pending[date, service, metric] += value

    def http_hooks(self, service: str | None = None):
        async def on_request(request: httpx.Request) -> None:
            key = service or _HOST_SERVICES.get(request.url.host)
            if key:
                self.add(key, requests=1)

        async def on_response(response: httpx.Response) -> None:
            key = service or _HOST_SERVICES.get(response.request.url.host)
            if key and response.status_code == 429:
                self.add(key, limited=1)

        return {"request": [on_request], "response": [on_response]}

    def _write(self, pending, today: str) -> dict[tuple[str, str], int]:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(self.path, timeout=1) as db:
            if not self._database_ready:
                db.execute("""CREATE TABLE IF NOT EXISTS daily_usage (
                    day TEXT NOT NULL, service TEXT NOT NULL, metric TEXT NOT NULL,
                    value INTEGER NOT NULL, PRIMARY KEY (day, service, metric)
                )""")
            if pending:
                db.executemany(
                    """INSERT INTO daily_usage VALUES (?, ?, ?, ?)
                       ON CONFLICT (day, service, metric) DO UPDATE
                       SET value = value + excluded.value""",
                    [(*key, value) for key, value in pending.items()],
                )
            if pending or not self._database_ready:
                cutoff = (datetime.now(_TZ).date() - timedelta(days=_RETENTION_DAYS)).isoformat()
                db.execute("DELETE FROM daily_usage WHERE day < ?", (cutoff,))
            rows = db.execute(
                "SELECT service, metric, value FROM daily_usage WHERE day = ?", (today,)
            ).fetchall()
        self._database_ready = True
        return {(service, metric): value for service, metric, value in rows}

    async def snapshot(self) -> dict[str, Any]:
        now = datetime.now(_TZ)
        today = now.date().isoformat()
        async with self._flush_lock:
            with self._lock:
                pending, self._pending = self._pending, Counter()
            write = asyncio.create_task(asyncio.to_thread(self._write, pending, today))
            try:
                values = await asyncio.shield(write)
            except asyncio.CancelledError:
                # The native SQLite operation continues. Keep it serialized until it finishes.
                try:
                    await write
                except (OSError, sqlite3.Error):
                    with self._lock:
                        self._pending.update(pending)
                raise
            except (OSError, sqlite3.Error):
                _LOG.warning("Could not persist aggregate service usage", exc_info=True)
                with self._lock:
                    self._pending.update(pending)
                return {"day": today, "updated_at": now.isoformat(), "services": None}
        return {
            "day": today,
            "updated_at": now.isoformat(),
            "services": [
                {
                    "id": key,
                    "name": name,
                    "group": group,
                    "metrics": [
                        {"id": metric, "label": label, "value": values.get((key, metric), 0)}
                        for metric, label in _METRICS[key].items()
                    ],
                }
                for key, name, group, _ in _SERVICES
            ],
        }

    async def persist_periodically(self) -> None:
        while True:
            await asyncio.sleep(30)
            with self._lock:
                pending = bool(self._pending)
            if pending:
                await self.snapshot()


def codex_buckets(payload: dict[str, Any]) -> list[dict[str, Any]]:
    by_id = payload.get("rateLimitsByLimitId")
    buckets = dict(by_id) if isinstance(by_id, dict) else {}
    general = payload.get("rateLimits")
    if isinstance(general, dict):
        limit_id = general.get("limitId")
        buckets.setdefault(limit_id if isinstance(limit_id, str) and limit_id else "codex", general)
    result = []
    for key, bucket in list(buckets.items())[:12]:
        if not isinstance(bucket, dict):
            continue
        windows = []
        for name in ("primary", "secondary"):
            window = bucket.get(name)
            if not isinstance(window, dict):
                continue
            used = window.get("usedPercent")
            if type(used) not in (float, int) or not 0 <= used <= 100 or not math.isfinite(used):
                continue
            minutes, reset = window.get("windowDurationMins"), window.get("resetsAt")
            windows.append(
                {
                    "id": name,
                    "minutes": minutes if type(minutes) is int and 0 < minutes <= 100_000 else None,
                    "remaining": round(100 - used, 2),
                    "resets_at": reset
                    if type(reset) is int and 0 < reset < 4_102_444_800
                    else None,
                }
            )
        if windows:
            label = bucket.get("limitName") or key
            result.append(
                {
                    "name": "Codex" if key == "codex" else str(label)[:80],
                    "windows": windows,
                }
            )
    return sorted(result, key=lambda item: item["name"] != "Codex")


class UsageQuota:
    """One shared refresh per provider, with stale data retained through transient errors."""

    def __init__(self, read, interval: int, unavailable_interval: int = 60) -> None:
        self._read = read
        self._interval = interval
        self._unavailable_interval = unavailable_interval
        self._lock = asyncio.Lock()
        self._next = 0.0
        self._value: dict[str, Any] = {"state": "disabled" if read is None else "unavailable"}

    async def get(self) -> dict[str, Any]:
        if self._read is None or time.monotonic() < self._next:
            return self._value
        async with self._lock:
            if time.monotonic() < self._next:
                return self._value
            try:
                result = await self._read()
            except (RuntimeError, OSError, ValueError, TimeoutError, httpx.HTTPError):
                result = None
            if result and result.get("permission_required"):
                self._value = {"state": "permission_required"}
                delay = 900
            elif result:
                self._value = {
                    **result,
                    "state": "current",
                    "updated_at": datetime.now(_TZ).isoformat(),
                }
                delay = self._interval
            else:
                state = "stale" if "updated_at" in self._value else "unavailable"
                self._value = {**self._value, "state": state}
                delay = self._unavailable_interval
            self._next = time.monotonic() + delay
            return self._value
