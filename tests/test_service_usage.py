import asyncio
import sqlite3
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.config import Settings
from jarvis.main import create_app
from jarvis.services.usage import ServiceUsage, UsageQuota, codex_buckets


@pytest.mark.asyncio
async def test_usage_persists_real_requests_without_details_or_duplicates(tmp_path):
    path = tmp_path / "usage.sqlite3"
    usage = ServiceUsage(path)
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(429)),
        event_hooks=usage.http_hooks(),
    ) as client:
        await client.get("https://gmail.googleapis.com/thread/private-body?token=private")
        await client.get("https://es.wikipedia.org/w/api.php")
        await client.get("https://example.com/page")
    usage.add("elevenlabs", characters=42, requests=1)
    usage.add("elevenlabs", cached=1)
    usage.add("codex", turns=1, total_tokens=2000, model_context_window=100_000)
    snapshots = await asyncio.gather(usage.snapshot(), usage.snapshot())
    assert snapshots[0]["services"] == snapshots[1]["services"]
    assert (await ServiceUsage(path).snapshot())["services"] == snapshots[0]["services"]
    with sqlite3.connect(path) as database:
        entries = database.execute("SELECT service, metric, value FROM daily_usage").fetchall()
    assert set(entries) == {
        ("gmail", "requests", 1),
        ("gmail", "limited", 1),
        ("wikipedia", "requests", 1),
        ("wikipedia", "limited", 1),
        ("elevenlabs", "characters", 42),
        ("elevenlabs", "requests", 1),
        ("elevenlabs", "cached", 1),
        ("codex", "turns", 1),
        ("codex", "total_tokens", 2000),
    }
    assert b"private" not in path.read_bytes()


@pytest.mark.asyncio
async def test_quota_uses_reported_windows_and_shares_cache_until_next_refresh():
    window = {"usedPercent": 24, "windowDurationMins": 300, "resetsAt": 1_800_000_000}
    buckets = codex_buckets(
        {
            "rateLimits": {
                "limitId": "codex",
                "primary": window,
                "secondary": {"usedPercent": 100},
            },
            "rateLimitsByLimitId": {
                "invalid": {"primary": {"usedPercent": True}},
                "other": {"limitName": "Modelo alternativo", "primary": {"usedPercent": 10}},
            },
        }
    )
    assert buckets[0]["windows"] == [
        {"id": "primary", "remaining": 76, "minutes": 300, "resets_at": 1_800_000_000},
        {"id": "secondary", "remaining": 0, "minutes": None, "resets_at": None},
    ]
    assert [bucket["name"] for bucket in buckets] == ["Codex", "Modelo alternativo"]
    read = AsyncMock(side_effect=[{"buckets": buckets}, TimeoutError()])
    quota = UsageQuota(read, 60)
    first, second = await asyncio.gather(quota.get(), quota.get())
    assert first == second
    assert first["state"] == "current"
    assert read.await_count == 1
    quota._next = 0
    assert await quota.get() == {**first, "state": "stale"}


def test_appa_quota_endpoint_only_returns_codex(tmp_path):
    app = create_app(Settings(project_root=tmp_path, brain_mode="fallback", voice_preload=False))
    with TestClient(app) as client:
        appa = client.get("/api/organizer/codex-usage")
        jarvis = client.get("/api/usage")
    assert appa.headers["cache-control"] == jarvis.headers["cache-control"] == "no-store"
    assert appa.json() == jarvis.json()["codex"] == {"state": "disabled"}
    assert len(jarvis.json()["services"]) == 15
