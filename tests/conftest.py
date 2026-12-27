"""Offline tests must never use the owner's Jarvis data or start real apps.

Loaded before test modules (including main.py's module-level create_app).
Live, opt-in model evaluations belong in scripts/, outside this process.
"""

from __future__ import annotations

import functools
import os
import socket
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import pytest

# Do not import machine-specific credentials, paths or connector settings into tests.
for _key in tuple(os.environ):
    if _key.startswith("JARVIS_"):
        os.environ.pop(_key)
with patch("dotenv.load_dotenv", return_value=False):
    from jarvis.config import PROJECT_ROOT, Settings

_collection_directory = tempfile.TemporaryDirectory(prefix="jarvis-test-collection-")
_test_root = Path(_collection_directory.name)
_original_init = Settings.__init__
_production_data = (PROJECT_ROOT / ".data").resolve()


@functools.wraps(_original_init)
def _isolated_init(self, *args, **kwargs):
    if not args:
        kwargs.setdefault("project_root", _test_root)
    kwargs.setdefault("appa_auto_discover", False)
    kwargs.setdefault("voice_preload", False)
    _original_init(self, *args, **kwargs)


Settings.__init__ = _isolated_init


def _audit(event, args):
    if event in {"subprocess.Popen", "os.system", "os.startfile", "os.startfile/2"}:
        raise RuntimeError(f"Offline test blocked real process/app launch: {event}")
    if event == "socket.connect":
        # Windows implements asyncio's private socketpair using a fresh loopback
        # listener. Permit only that stdlib frame, never arbitrary localhost APIs.
        socketpair = getattr(socket, "_fallback_socketpair", None)
        if socketpair is None or sys._getframe(1).f_code is not socketpair.__code__:
            raise RuntimeError("Offline test blocked a real network connection")
    if event in {"open", "sqlite3.connect"} and args and isinstance(args[0], (str, bytes)):
        candidate = Path(os.fsdecode(args[0])).resolve()
        if candidate == _production_data or _production_data in candidate.parents:
            raise RuntimeError("Offline test blocked access to production .data")


sys.addaudithook(_audit)


@pytest.fixture(autouse=True)
def isolated_default_settings(tmp_path):
    global _test_root
    previous = _test_root
    _test_root = tmp_path
    try:
        yield
    finally:
        _test_root = previous


def pytest_unconfigure(config):
    Settings.__init__ = _original_init
    _collection_directory.cleanup()
