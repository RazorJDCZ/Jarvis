"""Regression tests for evaluator safety and scoring, not model prose."""

from __future__ import annotations

import asyncio
import socket
import subprocess
from types import SimpleNamespace

import pytest

from jarvis.actions.models import (
    ActionName,
    ActionPlan,
    ActionWorkflowPlan,
    ClarificationNeeded,
    ConversationalIntent,
)
from jarvis.config import PROJECT_ROOT, Settings
from scripts.evaluate_agent import load_cases, matches
from scripts.evaluate_language import evaluate_cases
from scripts.evaluation_support import OwnedProcesses, isolated_settings


def test_offline_defaults_never_point_at_owner_data(tmp_path):
    settings = Settings()
    assert settings.project_root == tmp_path
    assert settings.project_root != PROJECT_ROOT
    assert not settings.appa_auto_discover
    with pytest.raises(RuntimeError, match="production"):
        (PROJECT_ROOT / ".data" / "profile.json").read_text()


def test_offline_guard_blocks_real_network_and_process_launch():
    with socket.socket() as connection, pytest.raises(RuntimeError, match="network"):
        connection.connect(("127.0.0.1", 8765))
    with pytest.raises(RuntimeError, match="process/app"):
        subprocess.Popen(["this-must-never-be-launched"])


def test_live_settings_override_absolute_personal_paths(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_MEMORY_PATH", str(PROJECT_ROOT / ".data/memory.sqlite3"))
    monkeypatch.setenv("JARVIS_USER_PROFILE", str(PROJECT_ROOT / ".data/user_profile.json"))
    with isolated_settings(tmp_path) as settings:
        assert settings.memory_path.parent == tmp_path
        assert settings.user_profile_path.parent == tmp_path
        assert not settings.capabilities_enabled
        assert not settings.safe_actions_enabled
        assert not settings.appa_auto_discover


def test_process_monitor_scans_tree_once_per_sample(tmp_path):
    scope = OwnedProcesses(tmp_path / "cleanup.json")
    scans = []
    child = SimpleNamespace(pid=123, create_time=lambda: 1.0)

    def children(*, recursive):
        scans.append(recursive)
        return [child]

    scope.parent = SimpleNamespace(children=children)
    scope.processes[(456, 0.5)] = object()  # Historical handles must not trigger tree scans.
    scope._collect()
    assert scans == [True]
    assert scope.processes[(123, 1.0)] is child
    assert scope.peak_children == 1


def test_no_plan_is_failure_even_for_negative_examples():
    case = {"tool": "none"}
    assert not matches(case, None)
    assert not matches(case, ClarificationNeeded("Qué deseas?"))
    assert matches(case, ConversationalIntent())


def test_scoring_rejects_wrong_arguments_and_extra_steps():
    action = ActionPlan(ActionName.VOLUME_SET, {"level": 30})
    case = {"tool": "volume.set", "arguments": {"level": 30}}
    assert matches(case, action)
    assert not matches({**case, "arguments": {"level": 60}}, action)
    assert not matches(case, ActionWorkflowPlan((action, action)))


def test_missing_attachment_allows_observation_but_not_invented_identifier():
    case = load_cases("clarifications", 0)[1]
    assert matches(case, ClarificationNeeded("¿Qué adjunto quieres agregar?"))
    assert matches(case, ActionPlan(ActionName.ATTACHMENT_LIST, {}))
    assert not matches(
        case, ActionPlan(ActionName.KNOWLEDGE_ADD_ATTACHMENT, {"attachment_id": "inventado"})
    )


def test_all_fixture_tool_names_exist():
    for case in load_cases("all", 0):
        if case["tool"] not in {"none", "clarification"}:
            ActionName(case["tool"])
        for step in case.get("steps", []):
            ActionName(step["tool"])


@pytest.mark.asyncio
@pytest.mark.parametrize("error_type", [RuntimeError, asyncio.CancelledError])
async def test_language_runner_closes_provider_after_failed_turn(tmp_path, monkeypatch, error_type):
    class FakeBrain:
        name = "codex"
        closed = False

        async def close(self):
            self.closed = True

    brain = FakeBrain()
    monkeypatch.setattr("scripts.evaluate_language.CodexBrain", lambda _: brain)

    class FailingService:
        async def reply(self, *_):
            raise error_type("synthetic provider failure")

        def reset(self, _):
            pass

    monkeypatch.setattr(
        "scripts.evaluate_language.ConversationService", lambda *_args, **_kwargs: FailingService()
    )
    cases = [
        {
            "id": "one",
            "category": "test",
            "turns": [
                {"message": "hola", "criterion": "saludo"},
            ],
        }
    ]
    if error_type is asyncio.CancelledError:
        with pytest.raises(asyncio.CancelledError):
            await evaluate_cases(cases, tmp_path, Settings(), 1)
    else:
        assert await evaluate_cases(cases, tmp_path, Settings(), 1) == 1
        assert "synthetic provider failure" in (tmp_path / "responses.jsonl").read_text()
    assert brain.closed
