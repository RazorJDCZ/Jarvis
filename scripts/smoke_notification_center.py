"""Isolated visual smoke test for the desktop and Android notification center."""

from __future__ import annotations

import asyncio
import json
import re
import socket
import tempfile
from datetime import UTC, datetime
from pathlib import Path

import uvicorn
from playwright.async_api import BrowserContext, Route, async_playwright

from jarvis.config import Settings
from jarvis.main import create_app

ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / "artifacts"


def available_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return int(listener.getsockname()[1])


async def notification_fixture(route: Route) -> None:
    now = datetime.now(UTC).isoformat()
    await route.fulfill(
        status=200,
        content_type="application/json",
        body=json.dumps(
            {
                "notifications": [
                    {
                        "notification_id": "smoke-reminder",
                        "event": "reminder",
                        "title": "Revisar la agenda de mañana",
                        "created_at": now,
                        "acknowledged": False,
                    },
                    {
                        "notification_id": "smoke-system",
                        "event": "system-alert",
                        "message": "La memoria volvió a un nivel normal.",
                        "created_at": now,
                        "acknowledged": False,
                    },
                ]
            }
        ),
    )


async def prepare_context(context: BrowserContext) -> None:
    await context.route(re.compile(r".*/api/notifications(?:\?.*)?$"), notification_fixture)


async def main() -> None:
    ARTIFACTS.mkdir(exist_ok=True)
    port = available_port()
    with tempfile.TemporaryDirectory(prefix="jarvis-notification-smoke-") as directory:
        settings = Settings(
            project_root=Path(directory),
            host="127.0.0.1",
            port=port,
            brain_mode="fallback",
            appa_url="",
            appa_token="",
            appa_auto_discover=False,
            information_verification_enabled=False,
            semantic_enabled=False,
            voice_preload=False,
        )
        server = uvicorn.Server(
            uvicorn.Config(create_app(settings), host=settings.host, port=port, log_level="error")
        )
        server_task = asyncio.create_task(server.serve())
        try:
            for _ in range(100):
                if server.started:
                    break
                if server_task.done():
                    await server_task
                await asyncio.sleep(0.05)
            if not server.started:
                raise RuntimeError("El servidor aislado no inició a tiempo.")

            errors: list[str] = []
            async with async_playwright() as playwright:
                browser = await playwright.chromium.launch(channel="chrome", headless=True)
                try:
                    desktop_context = await browser.new_context(
                        viewport={"width": 1280, "height": 850}
                    )
                    await prepare_context(desktop_context)
                    desktop = await desktop_context.new_page()
                    desktop.on("pageerror", lambda error: errors.append(str(error)))
                    await desktop.goto(f"http://127.0.0.1:{port}", wait_until="networkidle")
                    await desktop.locator("#notificationCount").wait_for(state="visible")
                    desktop_count = await desktop.locator("#notificationCount").inner_text()
                    await desktop.locator("#notificationCenterButton").click()
                    await desktop.locator("#notificationCenterDialog[open]").wait_for()
                    desktop_cards = await desktop.locator(".notification-card").count()
                    desktop_chat_leaks = await desktop.locator("#messages").get_by_text(
                        "La memoria volvió a un nivel normal.", exact=True
                    ).count()
                    desktop_overflow = await desktop.evaluate(
                        "document.documentElement.scrollWidth > "
                        "document.documentElement.clientWidth"
                    )
                    await desktop.screenshot(
                        path=ARTIFACTS / "notification-center-desktop.png", full_page=False
                    )
                    await desktop_context.close()

                    mobile_context = await browser.new_context(
                        viewport={"width": 412, "height": 780},
                        user_agent=(
                            "Mozilla/5.0 (Linux; Android 16; Pixel 8) AppleWebKit/537.36 "
                            "Chrome/140 Mobile Safari/537.36 JarvisAndroid/1.3.1"
                        ),
                    )
                    await prepare_context(mobile_context)
                    mobile = await mobile_context.new_page()
                    mobile.on("pageerror", lambda error: errors.append(str(error)))
                    await mobile.goto(f"http://127.0.0.1:{port}", wait_until="networkidle")
                    await mobile.locator("#notificationCount").wait_for(state="visible")
                    await mobile.locator("#notificationCenterButton").click()
                    await mobile.locator("#notificationCenterDialog[open]").wait_for()
                    mobile_box = await mobile.locator("#notificationCenterDialog").bounding_box()
                    mobile_cards = await mobile.locator(".notification-card").count()
                    mobile_overflow = await mobile.evaluate(
                        "document.documentElement.scrollWidth > "
                        "document.documentElement.clientWidth"
                    )
                    await mobile.screenshot(
                        path=ARTIFACTS / "notification-center-android.png", full_page=False
                    )
                    await mobile_context.close()
                finally:
                    await browser.close()

            result = {
                "desktop_badge": desktop_count,
                "desktop_cards": desktop_cards,
                "desktop_chat_leaks": desktop_chat_leaks,
                "desktop_overflow": desktop_overflow,
                "android_cards": mobile_cards,
                "android_full_width": bool(
                    mobile_box and mobile_box["x"] == 0 and mobile_box["width"] == 412
                ),
                "android_overflow": mobile_overflow,
                "browser_errors": errors,
            }
            print(json.dumps(result, ensure_ascii=False))
            if result != {
                "desktop_badge": "2",
                "desktop_cards": 2,
                "desktop_chat_leaks": 0,
                "desktop_overflow": False,
                "android_cards": 2,
                "android_full_width": True,
                "android_overflow": False,
                "browser_errors": [],
            }:
                raise SystemExit(1)
        finally:
            server.should_exit = True
            await asyncio.wait_for(server_task, timeout=15)


if __name__ == "__main__":
    asyncio.run(main())
