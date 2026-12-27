"""Read-only timing check for the Assistant <-> Mi día transition."""

from __future__ import annotations

import asyncio
import json
import statistics
import time

from playwright.async_api import async_playwright

BASE_URL = "http://127.0.0.1:8765"


async def main() -> None:
    errors: list[str] = []
    samples: list[dict[str, float | int]] = []
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(channel="chrome", headless=True)
        try:
            context = await browser.new_context(
                viewport={"width": 1280, "height": 900},
                service_workers="block",
            )
            page = await context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            await page.goto(BASE_URL, wait_until="domcontentloaded")
            await page.locator("#micButton").wait_for()

            for _ in range(3):
                started = time.perf_counter()
                async with page.expect_navigation(wait_until="domcontentloaded"):
                    await page.locator(".organizer-launch").click()
                shell_ms = (time.perf_counter() - started) * 1000
                await page.locator("#syncStatus[data-state='ready']").wait_for()
                ready_ms = (time.perf_counter() - started) * 1000
                samples.append(
                    {
                        "to_day_shell_ms": round(shell_ms, 1),
                        "to_day_ready_ms": round(ready_ms, 1),
                        "day_nodes_at_ready": await page.locator("*").count(),
                        "proposal_forms_at_ready": await page.locator(
                            "#proposals form"
                        ).count(),
                    }
                )

                started = time.perf_counter()
                async with page.expect_navigation(wait_until="domcontentloaded"):
                    await page.locator('.day-view-switch a[href="/"]').click()
                await page.locator("#micButton").wait_for()
                samples[-1]["to_assistant_ready_ms"] = round(
                    (time.perf_counter() - started) * 1000,
                    1,
                )
        finally:
            await browser.close()

    result = {
        "cycles": samples,
        "median_day_ready_ms": round(
            statistics.median(float(item["to_day_ready_ms"]) for item in samples),
            1,
        ),
        "median_assistant_ready_ms": round(
            statistics.median(float(item["to_assistant_ready_ms"]) for item in samples),
            1,
        ),
        "browser_errors": errors,
    }
    print(json.dumps(result, ensure_ascii=False))
    if errors or any(int(item["proposal_forms_at_ready"]) > 6 for item in samples):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
