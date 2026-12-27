"""Isolation and process ownership for opt-in, synthetic live evaluations."""

from __future__ import annotations

import json
import os
import threading
from contextlib import contextmanager, suppress
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from unittest.mock import patch
from zoneinfo import ZoneInfo

import psutil

from jarvis.config import Settings


def timestamp():
    return datetime.now(ZoneInfo("America/Guayaquil")).isoformat()


@contextmanager
def isolated_settings(directory):
    """Keep provider selection, but never inherit paths to the owner's databases."""
    root = Path(directory)
    paths = {
        "JARVIS_USER_PROFILE": str(root / "profile.json"),
        "JARVIS_MEMORY_PATH": str(root / "memory.sqlite3"),
        "JARVIS_AGENT_STATE_DATABASE": str(root / "agent.sqlite3"),
        "JARVIS_CAPABILITY_DATABASE": str(root / "capabilities.sqlite3"),
        "JARVIS_REMOTE_DATABASE": str(root / "remote.sqlite3"),
    }
    with patch.dict(os.environ, paths):
        yield replace(
            Settings(),
            project_root=root,
            brain_mode="codex",
            memory_enabled=False,
            semantic_enabled=False,
            voice_preload=False,
            safe_actions_enabled=False,
            action_model_planning=False,
            capabilities_enabled=False,
            information_verification_enabled=False,
            appa_auto_discover=False,
            appa_bridge_config="",
            appa_url="",
            appa_token="",
            remote_access_enabled=False,
            codex_max_parallel=1,
        )


class OwnedProcesses:
    """Track descendants of this evaluator, never kill by executable name.

    Client.close() is the first cleanup path. The tracker catches descendants even
    if their app-server parent exits first; psutil checks PID reuse before signals.
    """

    def __init__(self, report):
        self.report = Path(report)
        self.parent = psutil.Process()
        self.processes = {}
        self.terminated = set()
        self.peak_children = 0
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._watch, daemon=True)

    def _collect(self):
        # One process-tree scan per sample, not one scan for every historical child.
        try:
            children = self.parent.children(recursive=True)
            self.peak_children = max(self.peak_children, len(children))
            for process in children:
                self.processes[(process.pid, process.create_time())] = process
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            pass

    def _watch(self):
        while not self.stop.wait(0.5):
            self._collect()

    def __enter__(self):
        if self.parent.children():
            raise RuntimeError("Run live evaluation in a fresh, dedicated Python process")
        self.thread.start()
        return self

    def __exit__(self, *_exc):
        self.stop.set()
        self.thread.join()
        self._collect()
        tracked = list(self.processes.values())
        _, alive = psutil.wait_procs(tracked, timeout=3)
        terminated = []
        for process in alive:
            try:
                process.terminate()
                terminated.append(process.pid)
            except psutil.NoSuchProcess:
                pass
        _, alive = psutil.wait_procs(alive, timeout=3)
        self.terminated.update(terminated)
        for process in alive:
            with suppress(psutil.NoSuchProcess):
                process.kill()
        _, alive = psutil.wait_procs(alive, timeout=3)
        self.report.parent.mkdir(parents=True, exist_ok=True)
        self.report.write_text(
            json.dumps(
                {
                    "date": timestamp(),
                    "evaluator_pid": os.getpid(),
                    "tracked_pids": [p.pid for p in tracked],
                    "fallback_terminated_pids": sorted(self.terminated),
                    "peak_observed_children": self.peak_children,
                    "remaining_pids": [p.pid for p in alive],
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        if alive:
            raise RuntimeError("Evaluation child processes remain; see cleanup report")

    def recycle(self):
        """Bound child resources between batches after the client has closed."""
        self.__exit__()
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self._watch, daemon=True)
        self.__enter__()
