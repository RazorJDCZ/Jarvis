"""Evaluate current Codex planning without constructing any action executor."""

from __future__ import annotations

import argparse
import asyncio
import json
import time
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from jarvis.actions.models import ActionPlan, ActionWorkflowPlan, ConversationalIntent
from jarvis.actions.planner import LocalActionPlanner
from jarvis.providers.codex_app_server import CodexAppServerClient

try:
    from scripts.evaluation_support import OwnedProcesses, isolated_settings, timestamp
except ModuleNotFoundError:
    from evaluation_support import OwnedProcesses, isolated_settings, timestamp

FIXTURES = {
    "core": "agent_intents.json",
    "adversarial": "agent_intents_adversarial.json",
    "regressions": "agent_intents_regressions.json",
    "negative": "agent_intents_negative.json",
    "final": "agent_intents_final.json",
    "current": "agent_intents_current.json",
    "clarifications": "agent_intents_clarifications.json",
}


def load_cases(fixture_name: str, limit: int) -> list[dict]:
    fixture_dir = Path(__file__).parents[1] / "tests" / "fixtures"
    names = tuple(FIXTURES) if fixture_name == "all" else (fixture_name,)
    cases = []
    for name in names:
        cases.extend(
            {**case, "fixture": name}
            for case in json.loads((fixture_dir / FIXTURES[name]).read_text(encoding="utf-8"))
        )
    return cases[:limit] if limit else cases


def describe_plan(plan):
    steps = (
        plan.steps
        if isinstance(plan, ActionWorkflowPlan)
        else ((plan,) if isinstance(plan, ActionPlan) else ())
    )
    return {
        "kind": type(plan).__name__,
        "steps": [{"tool": step.name.value, "arguments": step.arguments} for step in steps],
        "question": getattr(plan, "question", ""),
    }


def matches(case, plan):
    if "acceptable" in case:
        return any(matches(alternative, plan) for alternative in case["acceptable"])
    # A timeout/invalid model output is not a successful decision to do nothing.
    if case["tool"] == "none":
        return isinstance(plan, ConversationalIntent)
    if "kind" in case:
        return type(plan).__name__ == case["kind"]
    actual = describe_plan(plan)["steps"]
    expected = case.get("steps", [{"tool": case["tool"], "arguments": case.get("arguments", {})}])
    return len(actual) == len(expected) and all(
        a["tool"] == e["tool"]
        and all(a["arguments"].get(key) == value for key, value in e.get("arguments", {}).items())
        for a, e in zip(actual, expected, strict=True)
    )


async def evaluate(args):
    cases = load_cases(args.fixture, 0)[args.offset :]
    cases = cases[: args.limit] if args.limit else cases
    output = Path(args.output)
    output.mkdir(parents=True, exist_ok=True)
    with (
        TemporaryDirectory(prefix="jarvis-planning-") as directory,
        isolated_settings(directory) as settings,
        OwnedProcesses(output / "cleanup.json") as processes,
    ):
        settings = replace(
            settings, action_model_planning=True, codex_model=args.model or settings.codex_model
        )
        client = CodexAppServerClient(settings)
        planner = LocalActionPlanner(
            settings, tuple(LocalActionPlanner._TOOL_GUIDE), codex_client=client
        )
        rows = []
        unresolved = 0
        (output / "metadata.json").write_text(
            json.dumps(
                {
                    "date": timestamp(),
                    "provider": "codex",
                    "model": settings.codex_model,
                    "effort": settings.codex_action_effort,
                    "cases": len(cases),
                    "scope": "planner only; no ActionEngine, catalog, connectors or execution",
                    "grading": (
                        "exact step count, tool names and specified arguments; None is failure"
                    ),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        try:
            with (output / "responses.jsonl").open("w", encoding="utf-8", buffering=1) as log:
                for index, case in enumerate(cases, 1):
                    before = time.perf_counter()
                    row = {"index": index + args.offset, **case}
                    try:
                        plan = await asyncio.wait_for(
                            planner.plan(case["text"], context=tuple(case.get("context", []))),
                            timeout=args.timeout,
                        )
                        row.update(prediction=describe_plan(plan), passed=matches(case, plan))
                    except Exception as exc:
                        row.update(error=f"{type(exc).__name__}: {str(exc)[:250]}", passed=False)
                    row["seconds"] = round(time.perf_counter() - before, 2)
                    rows.append(row)
                    log.write(json.dumps(row, ensure_ascii=False) + "\n")
                    print(
                        f"{index}/{len(cases)} {'OK' if row['passed'] else 'FAIL'} "
                        f"{case['fixture']} {case['tool']} {row['seconds']}s",
                        flush=True,
                    )
                    unavailable = (
                        "error" in row or row.get("prediction", {}).get("kind") == "NoneType"
                    )
                    unresolved = unresolved + 1 if unavailable else 0
                    if unresolved >= 2:
                        print(
                            "Stopping after two unavailable/invalid decisions; preserve and retry.",
                            flush=True,
                        )
                        break
                    if index % 10 == 0 or unavailable:
                        await client.close()
                        await asyncio.to_thread(processes.recycle)
        finally:
            await client.close()
        summary = {
            "completed": len(rows),
            "planned": len(cases),
            "passed": sum(row["passed"] for row in rows),
            "failed": [row for row in rows if not row["passed"]],
        }
        (output / "summary.json").write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    return 0 if len(rows) == len(cases) and all(row["passed"] for row in rows) else 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", default="", help="Defaults to configured Codex model")
    parser.add_argument("--fixture", choices=(*FIXTURES, "all"), default="all")
    parser.add_argument("--limit", type=int, default=0)
    parser.add_argument("--offset", type=int, default=0, help="Skip completed corpus rows")
    parser.add_argument("--timeout", type=float, default=90)
    parser.add_argument("--output", default=".data/agent-eval")
    args = parser.parse_args()
    if args.offset < 0 or args.offset >= len(load_cases(args.fixture, 0)):
        parser.error("--offset must identify a row in the corpus")
    if args.limit < 0 or args.limit > len(load_cases(args.fixture, 0)) - args.offset:
        parser.error("--limit must be zero or within the corpus size")
    return asyncio.run(evaluate(args))


if __name__ == "__main__":
    raise SystemExit(main())
