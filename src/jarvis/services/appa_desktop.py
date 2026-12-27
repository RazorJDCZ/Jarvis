from __future__ import annotations

import os
from pathlib import Path

from jarvis.config import Settings


def appa_executable(config: Settings) -> Path | None:
    configured = os.getenv("JARVIS_APPA_EXECUTABLE", "").strip()
    candidates = [Path(configured)] if configured and Path(configured).is_absolute() else []
    candidates.extend((
        Path.home() / "Desktop" / "Appa Jarvis.exe",
        config.project_root / "appa" / "src-tauri" / "target" / "release" / "appa.exe",
        config.project_root.parent / "appa" / "src-tauri" / "target" / "release" / "appa.exe",
    ))
    return next((path for path in candidates if path.suffix.casefold() == ".exe" and path.is_file()), None)
