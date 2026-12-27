from __future__ import annotations

import asyncio
import re
import time
from collections import OrderedDict
from dataclasses import asdict, dataclass, replace
from datetime import UTC, datetime, timedelta
from threading import Event
from uuid import uuid4

from jarvis.actions.audit import ActionAuditLog
from jarvis.actions.catalog import ActionCatalog, ActionSecurityError
from jarvis.actions.decisions import ActionDecision, ActionDecisionInterpreter
from jarvis.actions.desktop_pro import DesktopPro, desktop_intent, fingerprint
from jarvis.actions.models import (
    ActionName,
    ActionOutcome,
    ActionPlan,
    ActionRisk,
    ActionSource,
    ActionStatus,
    ActionWorkflowPlan,
    AgentGoalComplete,
    BlockedIntent,
    ClarificationNeeded,
    ConversationalIntent,
    ExecutionResult,
    PendingAction,
    PendingDialog,
    PreparedAction,
    PreparedWorkflow,
)
from jarvis.actions.parser import DeterministicActionParser, normalize_request
from jarvis.actions.planner import LocalActionPlanner
from jarvis.config import Settings
from jarvis.providers.codex_app_server import CodexAppServerClient
from jarvis.schemas import ProviderStatus
from jarvis.services.agent_state import AgentStateStore, StoredGoal
from jarvis.services.workflows import project_snapshot
from jarvis.services.day_assistant import command_intent

_CHOOSE_REQUEST = "La solicitud incluye varios pasos. Dime cuál quieres que atienda primero."


@dataclass(frozen=True, slots=True)
class VisualSessionContext:
    monitor: str
    monitor_label: str
    summary: str
    interactive_elements: tuple[str, ...]
    last_target: str | None
    created_at: float


@dataclass(frozen=True, slots=True)
class PendingClarification:
    original_request: str
    question: str
    created_at: float


@dataclass(frozen=True, slots=True)
class AgentSessionContext:
    turns: tuple[dict[str, str], ...]
    updated_at: float


@dataclass(frozen=True, slots=True)
class ActiveAgentGoal:
    original_request: str
    remaining_rounds: int
    remaining_actions: int
    continue_after_current: bool
    remote: bool
    created_at: float


class ActionEngine:
    _VISUAL_ACTIONS = frozenset(
        {
            ActionName.SCREEN_DESCRIBE,
            ActionName.SCREEN_ASK,
            ActionName.SCREEN_FIND,
            ActionName.SCREEN_CLICK,
        }
    )
    _VISUAL_CONTEXT_SECONDS = 300
    _AGENT_CONTEXT_SECONDS = 900
    _CLARIFICATION_SECONDS = 180
    _REMOTE_DIRECT_ACTIONS = frozenset(
        {
            ActionName.APP_LIST,
            ActionName.BROWSER_LIST_TABS,
            ActionName.BROWSER_READ,
            ActionName.SCREEN_LIST,
            ActionName.SYSTEM_STATUS,
            ActionName.FILE_SEARCH,
            ActionName.PERSONAL_SEARCH,
            ActionName.UI_INSPECT,
            ActionName.VOLUME_GET,
            ActionName.WINDOW_CURRENT,
            ActionName.WINDOW_LIST,
            ActionName.SKILL_LIST,
            ActionName.TASK_LIST,
            ActionName.PROJECT_LIST,
            ActionName.CALENDAR_LIST,
            ActionName.INBOX_LIST,
            ActionName.FOCUS_STATUS,
            ActionName.APPA_BRIEFING,
            ActionName.MAIL_SEARCH,
            ActionName.REMINDER_LIST,
            ActionName.ACTION_HISTORY,
            ActionName.KNOWLEDGE_LIST,
            ActionName.KNOWLEDGE_SEARCH,
            ActionName.ATTACHMENT_LIST,
            ActionName.PERMISSION_LIST,
            ActionName.DEV_LIST,
            ActionName.DEV_INSPECT,
            ActionName.DEV_SEARCH,
            ActionName.GAME_LIST,
        }
    )
    _REMEMBERABLE_ACTIONS = frozenset(
        {
            ActionName.BROWSER_OPEN,
            ActionName.BROWSER_SEARCH,
            ActionName.BROWSER_NEW_TAB,
            ActionName.BROWSER_SWITCH_TAB,
            ActionName.VOLUME_SET,
            ActionName.VOLUME_CHANGE,
            ActionName.VOLUME_MUTE,
            ActionName.MEDIA_PLAY_PAUSE,
            ActionName.MEDIA_NEXT,
            ActionName.MEDIA_PREVIOUS,
            ActionName.MEDIA_STOP,
            ActionName.WINDOW_FOCUS,
            ActionName.WINDOW_MINIMIZE,
            ActionName.WINDOW_MAXIMIZE,
            ActionName.WINDOW_RESTORE,
            ActionName.POINTER_SCROLL,
            ActionName.DESKTOP_SHOW,
        }
    )

    def __init__(
        self,
        settings: Settings,
        catalog: ActionCatalog | None = None,
        parser: DeterministicActionParser | None = None,
        planner: LocalActionPlanner | None = None,
        audit: ActionAuditLog | None = None,
        codex_client: CodexAppServerClient | None = None,
    ) -> None:
        self.settings = settings
        self.catalog = catalog or ActionCatalog(
            settings.data_dir,
            settings.browser_search_url,
            settings,
            codex_client=codex_client,
        )
        self.parser = parser or DeterministicActionParser()
        self.planner = planner or LocalActionPlanner(
            settings,
            self.catalog.action_names,
            codex_client=codex_client,
        )
        self.audit = audit or ActionAuditLog(settings.data_dir / "action-audit.jsonl")
        self._pending: OrderedDict[str, PendingAction] = OrderedDict()
        self._dialogs: OrderedDict[str, PendingDialog] = OrderedDict()
        self._visual_contexts: OrderedDict[str, VisualSessionContext] = OrderedDict()
        self._agent_contexts: OrderedDict[str, AgentSessionContext] = OrderedDict()
        self._clarifications: OrderedDict[str, PendingClarification] = OrderedDict()
        self._agent_goals: OrderedDict[str, ActiveAgentGoal] = OrderedDict()
        self._pro_tasks: dict[str, asyncio.Task] = {}
        self._pro_locations: set[str] = set()
        self.desktop_pro = DesktopPro(settings, self.catalog, codex_client) if isinstance(self.catalog, ActionCatalog) else None
        self._desktop_owner: str | None = None
        self._desktop_stop: Event | None = None
        self._desktop_progress = ""
        self.workflows = None
        self.agent_state = AgentStateStore(settings.agent_state_path)
        self._execution_lock = asyncio.Lock()

    @property
    def capabilities(self):
        return getattr(self.catalog, "capabilities", None)

    @property
    def rememberable_actions(self) -> frozenset[str]:
        return frozenset(action.value for action in self._REMEMBERABLE_ACTIONS)

    async def start(self, callback=None) -> None:
        capabilities = self.capabilities
        if capabilities is not None:
            await capabilities.start(callback)

    async def attachment_context(
        self,
        session_id: str,
        attachment_ids: tuple[str, ...],
        question: str,
    ) -> str:
        capabilities = self.capabilities
        if capabilities is None:
            return ""
        return await capabilities.attachment_context(session_id, attachment_ids, question)

    def _permission_allows(
        self,
        action: PreparedAction | PreparedWorkflow,
        remote: bool,
        session_id: str,
    ) -> bool:
        capabilities = self.capabilities
        if capabilities is None or action.risk is ActionRisk.HIGH:
            return False
        steps = action.steps if isinstance(action, PreparedWorkflow) else (action,)
        if not steps or any(step.name not in self._REMEMBERABLE_ACTIONS for step in steps):
            return False
        return all(
            capabilities.permissions.is_allowed(
                self._permission_key(step.name, remote, session_id),
                remote,
                action.risk,
            )
            for step in steps
        )

    @staticmethod
    def _permission_key(action: ActionName, remote: bool, session_id: str) -> str:
        if not remote:
            return action.value
        parts = session_id.split(":", maxsplit=2)
        device = parts[1] if len(parts) >= 2 and parts[0] == "remote" else "unknown"
        return f"{action.value}@device:{device[:32]}"

    def _can_remember(self, action: PreparedAction | PreparedWorkflow) -> bool:
        if action.risk is ActionRisk.HIGH:
            return False
        steps = action.steps if isinstance(action, PreparedWorkflow) else (action,)
        return bool(steps) and all(step.name in self._REMEMBERABLE_ACTIONS for step in steps)

    def _needs_confirmation(
        self,
        action: PreparedAction | PreparedWorkflow,
        remote: bool,
        session_id: str,
    ) -> bool:
        if action.risk is ActionRisk.HIGH:
            return True
        if action.risk is not ActionRisk.MEDIUM:
            return False
        if not remote and self.settings.local_trusted_actions:
            return False
        return not self._permission_allows(action, remote, session_id)

    async def status(self) -> ProviderStatus:
        browser = await self.catalog.browser.status()
        enabled = self.settings.safe_actions_enabled
        return ProviderStatus(
            available=enabled,
            name="Motor de acciones / Windows",
            detail=(
                f"Lista blanca activa; {len(self.catalog.action_names)} acciones; {browser.message}"
                if enabled
                else "El motor está desactivado mediante configuración"
            ),
        )

    async def vision_status(self) -> ProviderStatus:
        vision_controller = getattr(self.catalog, "vision", None)
        if vision_controller is None:
            return ProviderStatus(
                available=False,
                name="Visión Codex",
                detail="La percepción visual no está configurada",
            )
        result = await vision_controller.status()
        return ProviderStatus(
            available=result.success and self.settings.safe_actions_enabled,
            name=f"Visión Codex / {self.settings.codex_model}",
            detail=result.message,
        )

    def _prune_pending(self, now: float | None = None) -> None:
        current = time.monotonic() if now is None else now
        expired = [
            session for session, pending in self._pending.items() if current > pending.expires_at
        ]
        for session in expired:
            self._pending.pop(session, None)
        expired_contexts = [
            session
            for session, context in self._visual_contexts.items()
            if current - context.created_at > self._VISUAL_CONTEXT_SECONDS
        ]
        for session in expired_contexts:
            self._visual_contexts.pop(session, None)
        expired_agent_contexts = [
            session
            for session, context in self._agent_contexts.items()
            if current - context.updated_at > self._AGENT_CONTEXT_SECONDS
        ]
        for session in expired_agent_contexts:
            self._agent_contexts.pop(session, None)
        expired_clarifications = [
            session
            for session, clarification in self._clarifications.items()
            if current - clarification.created_at > self._CLARIFICATION_SECONDS
        ]
        for session in expired_clarifications:
            self._clarifications.pop(session, None)
        expired_goals = [
            session
            for session, goal in self._agent_goals.items()
            if time.time() - goal.created_at > self._AGENT_CONTEXT_SECONDS
        ]
        for session in expired_goals:
            self._drop_agent_goal(session)

    @staticmethod
    def _blocked(message: str) -> ActionOutcome:
        return ActionOutcome(status=ActionStatus.BLOCKED, message=message, risk=ActionRisk.BLOCKED)

    def _agent_context(self, session_id: str) -> tuple[dict[str, str], ...]:
        context = self._agent_contexts.get(session_id)
        return context.turns if context is not None else ()

    def _planner_context(
        self,
        session_id: str,
        conversation_context: tuple[dict[str, str], ...],
    ) -> tuple[dict[str, str], ...]:
        combined = list(self.agent_state.planner_context(session_id, limit=4))
        combined.extend(self._agent_context(session_id)[-2:])
        for item in conversation_context[-6:]:
            role = item.get("role", "")
            content = item.get("content", "").strip()[:500]
            if not content:
                continue
            combined.append(
                {
                    "request": content if role == "user" else "",
                    "action": "conversation-context",
                    "outcome": content if role == "assistant" else "",
                }
            )
        return tuple(combined[-10:])

    def _drop_agent_goal(self, session_id: str) -> ActiveAgentGoal | None:
        goal = self._agent_goals.pop(session_id, None)
        self.agent_state.delete_goal(session_id)
        return goal

    def _set_agent_goal(self, session_id: str, goal: ActiveAgentGoal) -> None:
        self._agent_goals[session_id] = goal
        self._agent_goals.move_to_end(session_id)
        self.agent_state.save_goal(
            StoredGoal(
                session_id=session_id,
                original_request=goal.original_request,
                remaining_rounds=goal.remaining_rounds,
                remaining_actions=goal.remaining_actions,
                continue_after_current=goal.continue_after_current,
                remote=goal.remote,
                created_at=goal.created_at,
                updated_at=time.time(),
            )
        )
        while len(self._agent_goals) > max(1, self.settings.max_sessions):
            expired_session, _ = self._agent_goals.popitem(last=False)
            self.agent_state.delete_goal(expired_session)

    def _get_agent_goal(self, session_id: str) -> ActiveAgentGoal | None:
        goal = self._agent_goals.get(session_id)
        if goal is not None:
            return goal
        stored = self.agent_state.load_goal(
            session_id,
            max_age_seconds=self._AGENT_CONTEXT_SECONDS,
        )
        if stored is None:
            return None
        goal = ActiveAgentGoal(
            original_request=stored.original_request,
            remaining_rounds=stored.remaining_rounds,
            remaining_actions=stored.remaining_actions,
            continue_after_current=stored.continue_after_current,
            remote=stored.remote,
            created_at=stored.created_at,
        )
        self._agent_goals[session_id] = goal
        return goal

    @staticmethod
    def _plan_label(plan: ActionPlan | ActionWorkflowPlan) -> str:
        if isinstance(plan, ActionWorkflowPlan):
            return " -> ".join(step.name.value for step in plan.steps)
        return plan.name.value

    def _remember_agent_turn(
        self,
        session_id: str,
        request: str,
        plan: ActionPlan | ActionWorkflowPlan,
        outcome: ActionOutcome,
    ) -> None:
        current = self._agent_contexts.get(session_id)
        turns = list(current.turns if current is not None else ())
        turns.append(
            {
                "request": request.strip()[:500],
                "action": self._plan_label(plan)[:80],
                "outcome": outcome.message.strip()[:500],
            }
        )
        now = time.monotonic()
        self._agent_contexts[session_id] = AgentSessionContext(tuple(turns[-4:]), now)
        self._agent_contexts.move_to_end(session_id)
        while len(self._agent_contexts) > max(1, self.settings.max_sessions):
            self._agent_contexts.popitem(last=False)

    def _request_clarification(
        self,
        session_id: str,
        clarification: ClarificationNeeded,
    ) -> ActionOutcome:
        if len(self.parser.workflow_parts(clarification.original_request)) > 1:
            self._clarifications.pop(session_id, None)
            self._drop_agent_goal(session_id)
            return ActionOutcome(
                ActionStatus.REJECTED,
                _CHOOSE_REQUEST,
                details={"clarification_required": True},
            )
        self._clarifications[session_id] = PendingClarification(
            original_request=clarification.original_request,
            question=clarification.question,
            created_at=time.monotonic(),
        )
        self._clarifications.move_to_end(session_id)
        while len(self._clarifications) > max(1, self.settings.max_sessions):
            self._clarifications.popitem(last=False)
        return ActionOutcome(
            status=ActionStatus.REJECTED,
            message=clarification.question,
            details={"clarification_required": True},
        )

    def supersede_pending(self, session_id: str) -> bool:
        """Cancel a confirmation when the user moves on to another request."""
        pending = self._pending.pop(session_id, None)
        if pending is None:
            return False
        self._drop_agent_goal(session_id)
        outcome = ActionOutcome(
            status=ActionStatus.CANCELLED,
            message="La acción pendiente fue reemplazada por una solicitud nueva.",
            action_id=pending.action_id,
            name=pending.action.name,
            risk=pending.action.risk,
            description=pending.action.description,
        )
        self.audit.record(session_id, pending.action, outcome)
        return True

    @staticmethod
    def _plan_size(plan: ActionPlan | ActionWorkflowPlan) -> int:
        return len(plan.steps) if isinstance(plan, ActionWorkflowPlan) else 1

    def _start_agent_goal(
        self,
        session_id: str,
        request: str,
        plan: ActionPlan | ActionWorkflowPlan,
        remote: bool,
    ) -> None:
        if not plan.continue_goal:
            self._drop_agent_goal(session_id)
            return
        self._set_agent_goal(
            session_id,
            ActiveAgentGoal(
                original_request=request.strip()[:1_000],
                remaining_rounds=self.settings.agent_max_rounds,
                remaining_actions=max(0, self.settings.agent_max_steps - self._plan_size(plan)),
                continue_after_current=True,
                remote=remote,
                created_at=time.time(),
            ),
        )

    async def try_handle(
        self,
        session_id: str,
        text: str,
        *,
        remote: bool = False,
        conversation_context: tuple[dict[str, str], ...] = (),
        pro_project: str | None = None,
    ) -> ActionOutcome | None:
        self._prune_pending()
        command = normalize_request(text)
        visual = desktop_intent(text)
        if visual:
            return await self._offer_desktop_pro(session_id, text, visual, pro_project, remote)
        organizer = getattr(self.capabilities, "organizer", None)
        day = getattr(organizer, "day_assistant", None)
        if day is not None and pro_project is None:
            compound = self._split_open_and_agenda(text)
            if compound is not None:
                opening, agenda_day = compound
                self.supersede_pending(session_id)
                self._clarifications.pop(session_id, None)
                self._drop_agent_goal(session_id)
                agenda = await self._read_agenda(session_id, organizer, day, agenda_day)
                opened = await self.try_handle(session_id, opening, remote=remote)
                if opened is None:
                    opened = self._blocked("No pude identificar la aplicación que quieres abrir.")
                return replace(
                    opened, message=agenda.message + "\n\n" + opened.message,
                    details={**opened.details, "agenda_status": agenda.status.value},
                )
        intent = command_intent(command) if day is not None else None
        if intent:
            kind, value = intent
            if kind == "agenda":
                return await self._read_agenda(session_id, organizer, day, value)
            try:
                await organizer.refresh_appa(watch=True)
                if kind == "brief":
                    info = await asyncio.to_thread(day.briefing)
                    sections = []
                    if info["events"]:
                        sections.append("Agenda: " + ", ".join(
                            f"{event['title']}" for event in info["events"][:3]
                        ))
                    if info["tasks"]:
                        sections.append("Pendientes con fecha: " + ", ".join(task["title"] for task in info["tasks"][:3]))
                    if info["changes"]:
                        sections.append(info["changes"][0])
                    if info["conflicts"]:
                        sections.append("Se cruzan " + " y ".join(info["conflicts"][0]))
                    if info["mail"]:
                        sections.append("Correo para revisar: " + info["mail"][0]["subject"])
                    answer = ". ".join(sections) + "." if sections else "No veo compromisos ni pendientes urgentes para hoy en los datos disponibles."
                    if info["appa"].get("error") or info["calendar"].get("error"):
                        answer += " Hay una conexión pendiente de actualizar."
                    details = {"day_brief": True}
                elif kind == "radar":
                    info = await asyncio.to_thread(day.radar, value)
                    name = info["project"]["name"]
                    due = info["project"].get("target_date")
                    pending = ", ".join(task["title"] for task in info["tasks"][:3])
                    answer = f"En {name}, falta {pending}." if pending else f"No veo tareas pendientes registradas en {name}."
                    if due:
                        answer += f" La fecha objetivo es {due[:10]}."
                    answer += f" Hay {len(info['blocks'])} bloques, {len(info['mail'])} correos y {len(info['jobs'])} encargos Pro vinculados."
                    details = {"day_radar": info["project"]["id"]}
                else:
                    info = await asyncio.to_thread(day.recommend, value)
                    answer = info.get("warning") or (
                        "Te dejé opciones para mover tus bloques. Revisa los horarios y elige cuáles guardar."
                        if info["moves"] else
                        "No encontré bloques de preparación que pueda reubicar con ese criterio. Tu agenda sigue igual."
                    )
                    details = {"day_reschedule": info["id"]} if info["moves"] else {}
            except (ValueError, RuntimeError) as exc:
                return self._blocked(str(exc))
            self.supersede_pending(session_id)
            self._clarifications.pop(session_id, None)
            return ActionOutcome(ActionStatus.COMPLETED, answer, details=details)
        delivery = getattr(organizer, "delivery", None)
        if delivery is not None:
            plan = re.fullmatch(
                r'\s*(?:(?:oye\s+)?jarvis[,\s]+)?(?:organ[ií]zame|planifica|planif[ií]came) (?:la |esta )?entrega'
                r'(?: del correo)?(?: con asunto)?\s+(.+?)\s+para (.+?)[.!?]*',
                text, re.I,
            )
            if plan:
                try:
                    result = await asyncio.to_thread(delivery.offer, plan[1].strip(' «»"'), plan[2])
                except (ValueError, RuntimeError) as exc:
                    return self._blocked(str(exc))
                self.supersede_pending(session_id)
                return ActionOutcome(ActionStatus.COMPLETED, "Preparé un plan para revisar.", details={"delivery": result["id"]})
        if self.workflows is not None:
            resume = re.fullmatch(
                r"\s*(?:(?:oye\s+)?jarvis[,:\s]+)?(?:retoma|reanuda)\s+([^:\n]+)"
                r"(?::\s*(.+))?",
                text, re.I | re.S,
            )
            try:
                reminder = await asyncio.to_thread(self.workflows.chat_reminder, text.strip())
                if reminder:
                    self.supersede_pending(session_id)
                    return ActionOutcome(ActionStatus.COMPLETED, reminder)
                if resume:
                    try:
                        job = self.workflows.resolve_job(resume[1])
                    except RuntimeError:
                        if pro_project is not None or re.search(
                            r"\b(?:pro|encargo|informe|proyecto)\b", normalize_request(resume[1])
                        ):
                            raise
                    else:
                        return self.offer_pro_resume(session_id, job, resume[2] or "", remote=remote)
            except (ValueError, RuntimeError) as exc:
                return self._blocked(str(exc))
        decision = re.sub(r"[,;.!?]+", " ", command)
        decision = re.sub(r"\s+", " ", decision).strip()
        dialog = self._dialogs.get(session_id)
        if dialog is not None and not await self.catalog.dialog_available(
            dialog.parent_handle,
            dialog.dialog_handle,
        ):
            self._dialogs.pop(session_id, None)
            dialog = None
        if dialog is not None:
            choice = self._match_dialog_choice(decision, dialog.options)
            if choice is not None:
                return await self._decide_dialog(session_id, dialog.action_id, choice)
            return self._dialog_outcome(
                dialog,
                prefix="El diálogo sigue esperando una decisión.",
            )
        pending = self._pending.get(session_id)
        spoken_decision = ActionDecisionInterpreter.interpret(text)
        if spoken_decision is ActionDecision.APPROVE:
            if pending is None:
                if session_id in self._clarifications:
                    return ActionOutcome(
                        ActionStatus.REJECTED, self._clarifications[session_id].question,
                        details={"clarification_required": True},
                    )
                if self._last_turn_requested_scope(conversation_context):
                    return ActionOutcome(
                        ActionStatus.REJECTED, _CHOOSE_REQUEST,
                        details={"clarification_required": True},
                    )
                return None
            if pending.action.name in {ActionName.DEV_CODEX_TASK, ActionName.DESKTOP_PRO}:
                return replace(
                    self._confirmation_outcome(pending),
                    message="Pulsa Activar Pro y ejecutar para autorizar el encargo en pantalla.",
                )
            remember = bool(re.search(r"\b(?:siempre|recuerda)\b", decision))
            return await self.decide(
                session_id,
                pending.action_id,
                approve=True,
                remember=remember,
            )
        if spoken_decision is ActionDecision.REJECT:
            if pending is not None:
                return await self.decide(session_id, pending.action_id, approve=False)
            if self._clarifications.pop(session_id, None) is not None:
                self._drop_agent_goal(session_id)
                return ActionOutcome(
                    status=ActionStatus.CANCELLED,
                    message="De acuerdo, descarté esa solicitud.",
                )
            return None

        # Confirmations are single-turn capabilities. Once the user starts a different
        # utterance, keeping an older mutation armed would let a later generic "sí" execute
        # the wrong action.
        if pending is not None:
            self.supersede_pending(session_id)
            pending = None

        pending_clarification = self._clarifications.get(session_id)
        if pending_clarification is not None and self.parser.is_explicitly_non_action(text):
            self._clarifications.pop(session_id, None)
            self._drop_agent_goal(session_id)
            pending_clarification = None
        resume_requested = (
            re.search(
                r"\b(?:continua|continúa|sigue|retoma|prosigue)(?:\s+con)?\b",
                decision,
            )
            is not None
        )
        resumable_goal = self._get_agent_goal(session_id) if resume_requested else None
        # Active goals normally advance within this same request or wait behind a
        # confirmation. A new independent utterance supersedes stale autonomous work.
        if pending_clarification is None and resumable_goal is None:
            self._drop_agent_goal(session_id)
        if re.fullmatch(r"(?:activa (?:el )?)?modo pro", command):
            return ActionOutcome(
                status=ActionStatus.COMPLETED,
                message=(
                    "Puedo activar Pro para un encargo concreto. Indica qué debe quedar listo "
                    "y en qué carpeta de D:\\Verano_2026, o usa el botón Modo Pro."
                ),
            )
        parsed = self.parser.parse(text)
        if isinstance(parsed, BlockedIntent):
            self._clarifications.pop(session_id, None)
            return self._blocked(parsed.reason)
        if pro_project is not None:
            if not pro_project.strip():
                return ActionOutcome(
                    status=ActionStatus.COMPLETED,
                    message="Abre «Configurar ubicación de archivos» para elegir dónde trabajar. "
                    "Después dime qué quieres que prepare.",
                )
            self._clarifications.pop(session_id, None)
            self._drop_agent_goal(session_id)
            if not self.settings.safe_actions_enabled:
                return self._blocked("El motor de acciones está desactivado.")
            try:
                action = self.catalog.prepare(ActionPlan(
                    ActionName.DEV_CODEX_TASK,
                    {"workspace": "verano_2026", "project": pro_project, "instruction": text},
                ))
            except ActionSecurityError as exc:
                return self._blocked(str(exc))
            offer = self._request_confirmation(session_id, action, remote=remote)
            return replace(
                offer,
                message="Tengo el encargo listo. Revisa la carpeta y lo que voy a hacer. "
                "Cuando quieras, pulsa Confirmar encargo.",
            )
        planning_text = text
        continuation = False
        # A mixed request in the transcript is not an authorization to revive its steps.
        # A new, self-contained command is still eligible for deterministic parsing.
        if parsed is None and self._last_turn_requested_scope(conversation_context):
            return ActionOutcome(
                ActionStatus.REJECTED, _CHOOSE_REQUEST,
                details={"clarification_required": True},
            )
        if resumable_goal is not None and pending_clarification is None:
            continuation = True
            planning_text = (
                "Retoma el objetivo persistente desde la evidencia verificada disponible. "
                f"Objetivo original: {resumable_goal.original_request}"
            )
        if pending_clarification is not None and parsed is None:
            if not self.parser.has_agent_intent(text) and len(
                self.parser.workflow_parts(pending_clarification.original_request)
            ) == 1:
                continuation = True
                planning_text = (
                    f"Solicitud original: {pending_clarification.original_request}\n"
                    f"Aclaración del usuario: {text.strip()}"
                )
            else:
                self._clarifications.pop(session_id, None)
        elif parsed is not None:
            self._clarifications.pop(session_id, None)

        parsed = await self._expand_explicit_workflow(
            session_id,
            planning_text,
            parsed,
            conversation_context,
        )
        if isinstance(parsed, BlockedIntent):
            return self._blocked(parsed.reason)
        semantic_candidate = False
        semantic_gate = getattr(self.planner, "likely_tool_request", None)
        if callable(semantic_gate) and not self.parser.is_explicitly_non_action(planning_text):
            semantic_candidate = bool(semantic_gate(planning_text))
        explicit_candidate = continuation or self.parser.has_agent_intent(planning_text)
        agent_candidate = explicit_candidate or semantic_candidate
        # A short reference such as "¿qué dice ese error?" must first resolve against
        # the last verified capture. Sending it to the semantic planner without that
        # grounding can make a small model invent an invalid monitor identifier.
        if parsed is None and not continuation:
            parsed = self._apply_visual_context(session_id, text, None)
        if parsed is None and agent_candidate:
            parsed = await self.planner.plan(
                planning_text,
                self._planner_context(session_id, conversation_context),
            )
        if isinstance(parsed, ConversationalIntent):
            self._clarifications.pop(session_id, None)
            self._drop_agent_goal(session_id)
            return None
        if isinstance(parsed, ClarificationNeeded):
            original_request = (
                pending_clarification.original_request
                if continuation and pending_clarification is not None
                else text.strip()
            )
            return self._request_clarification(
                session_id,
                replace(parsed, original_request=original_request),
            )
        if isinstance(parsed, AgentGoalComplete):
            return ActionOutcome(
                status=ActionStatus.COMPLETED,
                message=parsed.message,
                details={"agent_goal_complete": True},
            )
        parsed = self._apply_visual_context(session_id, text, parsed)
        if parsed is None:
            if explicit_candidate or self.parser.looks_visual(text):
                question = (
                    "Entendí que quieres que observe la pantalla. ¿Busco algo concreto o "
                    "describo todo lo visible?"
                    if self.parser.looks_visual(text)
                    else (
                        "Entendí que quieres que trabaje con la computadora, pero todavía falta "
                        "definir el resultado. ¿Qué debería quedar listo al terminar?"
                    )
                )
                return self._request_clarification(
                    session_id,
                    ClarificationNeeded(question, text.strip()[:1_000], 1.0),
                )
            return None
        self._clarifications.pop(session_id, None)
        if not self.settings.safe_actions_enabled:
            return self._blocked("El motor de acciones está desactivado en la configuración.")
        resolved = self._resolve_visual_reference(session_id, parsed)
        if isinstance(resolved, ActionOutcome):
            return resolved
        try:
            prepared = self._prepare(resolved)
        except ActionSecurityError as exc:
            return self._blocked(str(exc))
        except Exception as exc:
            return ActionOutcome(
                status=ActionStatus.FAILED,
                message=f"No pude preparar la acción de forma segura: {type(exc).__name__}.",
            )

        goal_request = resumable_goal.original_request if resumable_goal is not None else text
        goal_remote = remote or (resumable_goal.remote if resumable_goal is not None else False)
        self._start_agent_goal(session_id, goal_request, resolved, goal_remote)
        if prepared.name is ActionName.DEV_CODEX_TASK:
            self._drop_agent_goal(session_id)
        prepared = self._apply_remote_policy(prepared, goal_remote)
        if self._needs_confirmation(prepared, goal_remote, session_id):
            outcome = self._request_confirmation(session_id, prepared, remote=goal_remote)
        else:
            outcome = await self._execute(session_id, prepared)
        self._remember_agent_turn(session_id, text, resolved, outcome)
        return outcome

    def _split_open_and_agenda(self, text):
        parts = self.parser.workflow_parts(text)
        if len(parts) != 2:
            return None
        for opening, agenda in (parts, parts[::-1]):
            intent = command_intent(agenda)
            if intent is None or intent[0] not in {"agenda", "brief"}:
                continue
            parsed = self.parser.parse(opening)
            if isinstance(parsed, ActionPlan) and parsed.name in {
                ActionName.APP_OPEN, ActionName.GAME_LAUNCH, ActionName.BROWSER_OPEN,
            }:
                return opening, intent[1] or "hoy"
        return None

    @staticmethod
    def _last_turn_requested_scope(context):
        return bool(
            context and context[-1].get("role") == "assistant"
            and context[-1].get("content") == _CHOOSE_REQUEST
        )

    async def _read_agenda(self, session_id, organizer, day, selector):
        self.supersede_pending(session_id)
        self._clarifications.pop(session_id, None)
        self._drop_agent_goal(session_id)
        try:
            await organizer.refresh_appa(watch=True)
            message = await asyncio.to_thread(day.agenda, selector)
        except (RuntimeError, ValueError, OSError) as exc:
            return self._blocked(str(exc))
        return ActionOutcome(ActionStatus.COMPLETED, message)

    def _apply_remote_policy(
        self,
        action: PreparedAction | PreparedWorkflow,
        remote: bool,
    ) -> PreparedAction | PreparedWorkflow:
        if not remote:
            return action
        if isinstance(action, PreparedWorkflow):
            changes_state = any(
                step.name not in self._REMOTE_DIRECT_ACTIONS for step in action.steps
            )
            if changes_state and action.risk is ActionRisk.LOW:
                return replace(
                    action,
                    risk=ActionRisk.MEDIUM,
                    description=f"Autorizar desde el celular: {action.description}",
                )
            return action
        if action.risk is ActionRisk.LOW and action.name not in self._REMOTE_DIRECT_ACTIONS:
            return replace(
                action,
                risk=ActionRisk.MEDIUM,
                description=f"Autorizar desde el celular: {action.description}",
            )
        return action

    async def _expand_explicit_workflow(
        self,
        session_id: str,
        text: str,
        current: ActionPlan | ActionWorkflowPlan | None,
        conversation_context: tuple[dict[str, str], ...] = (),
    ) -> ActionPlan | ActionWorkflowPlan | BlockedIntent | None:
        if isinstance(current, ActionWorkflowPlan):
            return current
        parts = self.parser.workflow_parts(text)
        if not 2 <= len(parts) <= self.settings.agent_max_steps:
            return current
        steps: list[ActionPlan] = []
        for part in parts:
            candidate = self.parser.parse(part)
            if isinstance(candidate, BlockedIntent):
                return candidate
            if candidate is None and self.parser.looks_action_like(part):
                candidate = await self.planner.plan(
                    part,
                    self._planner_context(session_id, conversation_context),
                )
            if isinstance(candidate, ClarificationNeeded):
                return current
            if isinstance(candidate, ActionWorkflowPlan):
                steps.extend(candidate.steps)
            elif isinstance(candidate, ActionPlan):
                steps.append(candidate)
            else:
                return current
        if not 2 <= len(steps) <= self.settings.agent_max_steps:
            return current
        source = (
            ActionSource.CODEX
            if any(step.source is ActionSource.CODEX for step in steps)
            else (
                ActionSource.LOCAL_MODEL
                if any(step.source is ActionSource.LOCAL_MODEL for step in steps)
                else ActionSource.DETERMINISTIC
            )
        )
        return ActionWorkflowPlan(
            steps=tuple(steps),
            source=source,
            confidence=min(step.confidence for step in steps),
        )

    @staticmethod
    def _looks_like_visual_followup(command: str) -> bool:
        explicit_reference = re.search(
            r"\b(?:ahi|eso|ese|esa|este|esta)\b|"
            r"\b(?:pantalla|monitor|error|mensaje|ventana|boton|icono|imagen)\b|"
            r"\blo que (?:ves|aparece|mencionaste)\b",
            command,
        )
        question_or_instruction = re.match(
            r"^(?:que|cual|donde|como|por que|puedes leer|lee|dime|explica|"
            r"encuentra|localiza|haz clic|pulsa|presiona)\b",
            command,
        )
        return (
            explicit_reference is not None
            and question_or_instruction is not None
            and len(command.split()) <= 20
        )

    def _apply_visual_context(
        self,
        session_id: str,
        text: str,
        plan: ActionPlan | ActionWorkflowPlan | None,
    ) -> ActionPlan | ActionWorkflowPlan | None:
        context = self._visual_contexts.get(session_id)
        if plan is None:
            command = normalize_request(text)
            if context is None or not self._looks_like_visual_followup(command):
                return None
            return ActionPlan(
                name=ActionName.SCREEN_ASK,
                arguments={"question": text.strip(), "monitor": context.monitor},
            )

        def enrich(step: ActionPlan) -> ActionPlan:
            arguments = dict(step.arguments)
            if step.name in self._VISUAL_ACTIONS:
                if "monitor" not in arguments and context is not None:
                    arguments["monitor"] = context.monitor
                return replace(step, arguments=arguments)
            if (
                context is not None
                and step.name in {ActionName.BROWSER_CLICK, ActionName.UI_CLICK}
                and isinstance(arguments.get("target"), str)
            ):
                target = normalize_request(arguments["target"])
                known_elements = {
                    normalize_request(element) for element in context.interactive_elements
                }
                if target in known_elements:
                    return ActionPlan(
                        name=ActionName.SCREEN_CLICK,
                        arguments={
                            "target": arguments["target"],
                            "monitor": context.monitor,
                        },
                        source=step.source,
                        confidence=step.confidence,
                    )
            return step

        if isinstance(plan, ActionWorkflowPlan):
            return replace(plan, steps=tuple(enrich(step) for step in plan.steps))
        return enrich(plan)

    def _resolve_visual_reference(
        self,
        session_id: str,
        plan: ActionPlan | ActionWorkflowPlan,
    ) -> ActionPlan | ActionWorkflowPlan | ActionOutcome:
        def resolve_step(step: ActionPlan) -> ActionPlan | None:
            if (
                step.name is ActionName.SCREEN_CLICK
                and step.arguments.get("target") == self.parser.LAST_VISUAL_TARGET
            ):
                context = self._visual_contexts.get(session_id)
                if context is None or context.last_target is None:
                    return None
                arguments = dict(step.arguments)
                arguments["target"] = context.last_target
                arguments.setdefault("monitor", context.monitor)
                return ActionPlan(
                    name=step.name,
                    arguments=arguments,
                    source=step.source,
                    confidence=step.confidence,
                )
            return step

        if isinstance(plan, ActionWorkflowPlan):
            steps = tuple(resolve_step(step) for step in plan.steps)
            if any(step is None for step in steps):
                return ActionOutcome(
                    status=ActionStatus.REJECTED,
                    message=(
                        "No tengo un elemento visual reciente al que se refiera ‘ahí’. "
                        "Primero pídeme que lo localice."
                    ),
                )
            return ActionWorkflowPlan(
                steps=tuple(step for step in steps if step is not None),
                source=plan.source,
                confidence=plan.confidence,
                continue_goal=plan.continue_goal,
            )
        resolved = resolve_step(plan)
        if resolved is None:
            return ActionOutcome(
                status=ActionStatus.REJECTED,
                message=(
                    "No tengo un elemento visual reciente al que se refiera ‘ahí’. "
                    "Primero pídeme que lo localice."
                ),
            )
        return resolved

    def _prepare(self, plan: ActionPlan | ActionWorkflowPlan) -> PreparedAction | PreparedWorkflow:
        if isinstance(plan, ActionPlan):
            return self.catalog.prepare(plan)
        if not 2 <= len(plan.steps) <= self.settings.agent_max_steps:
            raise ActionSecurityError(
                f"Un flujo puede contener entre dos y {self.settings.agent_max_steps} acciones."
            )
        steps = tuple(self.catalog.prepare(step) for step in plan.steps)
        if any(step.name is ActionName.DEV_CODEX_TASK for step in steps):
            raise ActionSecurityError("Confirma cada encargo de Jarvis Pro por separado.")
        if any(step.name is ActionName.SCREEN_CLICK for step in steps):
            raise ActionSecurityError(
                "El clic visual debe ejecutarse por separado porque requiere dos confirmaciones."
            )
        risk_rank = {ActionRisk.LOW: 1, ActionRisk.MEDIUM: 2, ActionRisk.HIGH: 3}
        risk = max((step.risk for step in steps), key=risk_rank.__getitem__)
        description = "Ejecutar en orden: " + "; luego ".join(step.description for step in steps)
        return PreparedWorkflow(
            steps=steps,
            risk=risk,
            description=description,
            source=plan.source,
        )

    def _request_confirmation(
        self,
        session_id: str,
        action: PreparedAction | PreparedWorkflow,
        *,
        remote: bool = False,
    ) -> ActionOutcome:
        now = time.monotonic()
        action_id = uuid4().hex
        pending = PendingAction(
            action_id=action_id,
            session_id=session_id,
            action=action,
            created_at=now,
            expires_at=now + max(15, self.settings.action_confirmation_seconds),
            remote=remote,
        )
        self._pending[session_id] = pending
        self._pending.move_to_end(session_id)
        while len(self._pending) > max(1, self.settings.max_sessions):
            self._pending.popitem(last=False)
        outcome = self._confirmation_outcome(pending)
        self.audit.record(session_id, action, outcome)
        return outcome

    def _confirmation_outcome(self, pending: PendingAction) -> ActionOutcome:
        action = pending.action
        is_pro = action.name is ActionName.DEV_CODEX_TASK
        risk_label = "alto" if action.risk is ActionRisk.HIGH else "medio"
        if action.name is ActionName.DESKTOP_PRO:
            message = (
                "Revisa el alcance y pulsa Autorizar encargo. Pro analizará con Codex solo la "
                "ventana o el PDF indicados. Puedes detenerlo desde Jarvis."
            )
        elif is_pro:
            message = (
                "Te propongo activar Jarvis Pro para este encargo. Revisa la carpeta y la tarea "
                "en pantalla y pulsa Activar Pro y ejecutar si estás de acuerdo."
            )
        else:
            message = (
                f"Necesito tu confirmación para: {action.description}. Riesgo {risk_label}. "
                "Di confirma o cancela, o usa los botones de la interfaz."
            )
        return ActionOutcome(
            status=ActionStatus.PENDING,
            message=message,
            action_id=pending.action_id,
            name=action.name,
            risk=action.risk,
            description=action.description,
            requires_confirmation=True,
            details={"rememberable": self._can_remember(action)},
        )

    @staticmethod
    def _match_dialog_choice(text: str, options: tuple[str, ...]) -> str | None:
        command = re.sub(
            r"^(?:elige|selecciona|pulsa|presiona|haz clic en|quiero|escoge) "
            r"(?:la opcion )?",
            "",
            text,
        ).strip()
        normalized_options = sorted(
            ((normalize_request(option), option) for option in options),
            key=lambda item: len(item[0]),
            reverse=True,
        )
        aliases = {
            "guardar": {"guarda", "guardar", "si guarda", "quiero guardar"},
            "save": {"save", "guardar"},
            "no guardar": {
                "no guardes",
                "no guardar",
                "descarta",
                "descartar",
                "cierra sin guardar",
                "sin guardar",
            },
            "don't save": {"don't save", "do not save", "no guardar", "descartar"},
            "cancelar": {"cancela", "cancelar", "dejalo", "dejarlo"},
            "cancel": {"cancel", "cancela", "cancelar"},
            "permitir": {"permite", "permitir", "si permite", "acepta"},
            "allow": {"allow", "permite", "permitir"},
            "aceptar": {"acepta", "aceptar", "de acuerdo"},
            "ok": {"ok", "acepta", "de acuerdo"},
            "denegar": {"deniega", "denegar", "rechaza", "no permitas"},
            "deny": {"deny", "deniega", "rechaza"},
            "no": {"no", "rechaza"},
            "si": {"si", "acepta"},
            "yes": {"yes", "si", "acepta"},
        }
        for normalized, original in normalized_options:
            candidates = {normalized, f"opcion {normalized}", *aliases.get(normalized, set())}
            if command in candidates:
                return original
        return None

    @staticmethod
    def _dialog_action(dialog: PendingDialog) -> PreparedAction:
        return PreparedAction(
            name=ActionName.DIALOG_CHOOSE,
            arguments={
                "parent_handle": dialog.parent_handle,
                "dialog_handle": dialog.dialog_handle,
                "dialog_title": dialog.title,
                "dialog_message": dialog.message,
                "options": list(dialog.options),
            },
            risk=ActionRisk.MEDIUM,
            description=f"Responder al diálogo {dialog.title}",
            source=ActionSource.CONFIRMATION,
        )

    def _dialog_outcome(
        self,
        dialog: PendingDialog,
        prefix: str = "Apareció un diálogo que necesita tu decisión.",
    ) -> ActionOutcome:
        message = f" {dialog.message}" if dialog.message else ""
        options = ", ".join(dialog.options)
        return ActionOutcome(
            status=ActionStatus.PENDING,
            message=f"{prefix}{message} Opciones: {options}. ¿Qué quieres que haga?",
            action_id=dialog.action_id,
            name=ActionName.DIALOG_CHOOSE,
            risk=ActionRisk.MEDIUM,
            description=f"Responder al diálogo {dialog.title}",
            requires_confirmation=True,
            details={
                "dialog_title": dialog.title,
                "dialog_message": dialog.message,
                "dialog_options": list(dialog.options),
            },
        )

    def _request_dialog(self, session_id: str, payload: object) -> ActionOutcome | None:
        if not isinstance(payload, dict):
            return None
        parent_handle = payload.get("parent_handle")
        dialog_handle = payload.get("dialog_handle")
        title = payload.get("title")
        message = payload.get("message", "")
        raw_options = payload.get("options")
        if (
            isinstance(parent_handle, bool)
            or not isinstance(parent_handle, int)
            or isinstance(dialog_handle, bool)
            or not isinstance(dialog_handle, int)
            or not isinstance(title, str)
            or not isinstance(message, str)
            or not isinstance(raw_options, list)
        ):
            return None
        options = tuple(
            option.strip()[:120]
            for option in raw_options[:8]
            if isinstance(option, str) and option.strip()
        )
        if not options:
            return None
        now = time.monotonic()
        dialog = PendingDialog(
            action_id=uuid4().hex,
            session_id=session_id,
            parent_handle=parent_handle,
            dialog_handle=dialog_handle,
            title=title.strip()[:200] or "Diálogo de Windows",
            message=message.strip()[:600],
            options=options,
            created_at=now,
        )
        self._dialogs[session_id] = dialog
        self._dialogs.move_to_end(session_id)
        while len(self._dialogs) > max(1, self.settings.max_sessions):
            self._dialogs.popitem(last=False)
        outcome = self._dialog_outcome(dialog)
        self.audit.record(session_id, self._dialog_action(dialog), outcome)
        return outcome

    async def decide(
        self,
        session_id: str,
        action_id: str,
        approve: bool | None,
        choice: str | None = None,
        remember: bool = False,
    ) -> ActionOutcome:
        self._prune_pending()
        dialog = self._dialogs.get(session_id)
        if dialog is not None and dialog.action_id == action_id:
            selected = (
                self._match_dialog_choice(normalize_request(choice), dialog.options)
                if isinstance(choice, str) and choice.strip()
                else None
            )
            if selected is None and approve is False:
                selected = self._match_dialog_choice("cancelar", dialog.options)
            if selected is None:
                return self._dialog_outcome(
                    dialog,
                    prefix="Necesito que elijas una opción concreta; no asumiré una respuesta.",
                )
            return await self._decide_dialog(session_id, action_id, selected)
        pending = self._pending.get(session_id)
        if pending is None or pending.action_id != action_id:
            return ActionOutcome(
                status=ActionStatus.REJECTED,
                message="La confirmación no existe, expiró o pertenece a otra sesión.",
            )
        if pending.action.name is ActionName.DESKTOP_PRO and approve is True:
            if choice != "autorizar-escritorio":
                return self._confirmation_outcome(pending)
            if self._desktop_owner is not None or any(not task.done() for task in self._pro_tasks.values()):
                return replace(self._confirmation_outcome(pending), message="Ya hay un encargo activo. Detenlo o espera a que termine.")
            if self._execution_lock.locked():
                return replace(self._confirmation_outcome(pending), message="Otra acción está usando el motor. Reintenta cuando termine.")
        if pending.action.name is ActionName.DEV_CODEX_TASK and approve is True:
            if choice != "activar-pro":
                return self._confirmation_outcome(pending)
            if self._desktop_owner is not None:
                return replace(self._confirmation_outcome(pending), message="Termina el encargo de escritorio antes de iniciar otro encargo Pro.")
            if session_id in self._pro_tasks:
                return replace(
                    self._confirmation_outcome(pending),
                    message="Ya hay un encargo Pro activo en esta sesión.",
                )
            if pending.action.arguments.get("confirmed_project") in self._pro_locations:
                return replace(self._confirmation_outcome(pending), message="Pro ya está trabajando en esa carpeta.")
        self._pending.pop(session_id, None)
        if approve is not True:
            self._drop_agent_goal(session_id)
            outcome = ActionOutcome(
                status=ActionStatus.CANCELLED,
                message="Acción cancelada. No realicé ningún cambio.",
                action_id=action_id,
                name=pending.action.name,
                risk=pending.action.risk,
                description=pending.action.description,
            )
            self.audit.record(session_id, pending.action, outcome)
            return outcome
        if pending.action.name is ActionName.DESKTOP_PRO:
            self._desktop_owner = session_id
            stop = Event()
            self._desktop_stop = stop
            self._desktop_progress = "Iniciando encargo de escritorio"
            task = asyncio.create_task(self._run_desktop_pro(pending, stop))
            self._pro_tasks[session_id] = task
            task.add_done_callback(lambda finished: self._release_desktop_pro(session_id, finished))
            return await asyncio.shield(task)
        if pending.action.name is ActionName.DEV_CODEX_TASK and self.workflows is not None:
            job = self.workflows.begin(
                action_id,
                pending.action.arguments,
                self.workflows.job(pending.action.arguments.get("previous_job")),
            )
            task = asyncio.create_task(self._run_saved_pro(session_id, pending.action, job))
            self._pro_tasks[session_id] = task
            self._pro_locations.add(job["location"])
            task.add_done_callback(lambda finished: self._release_saved_pro(session_id, job, finished))
            return await asyncio.shield(task)
        outcome = await self._execute(session_id, pending.action, action_id)
        if remember and outcome.status is ActionStatus.COMPLETED:
            remembered = self._remember_permission(
                pending.action,
                pending.remote,
                session_id,
            )
            if remembered:
                return replace(
                    outcome,
                    message=(
                        f"{outcome.message} Recordar\u00e9 este permiso durante 30 d\u00edas "
                        "en este contexto."
                    ),
                    details={**outcome.details, "permission_remembered": True},
                )
        return outcome

    def _remember_permission(
        self,
        action: PreparedAction | PreparedWorkflow,
        remote: bool,
        session_id: str,
    ) -> bool:
        capabilities = self.capabilities
        if capabilities is None or action.risk is ActionRisk.HIGH:
            return False
        steps = action.steps if isinstance(action, PreparedWorkflow) else (action,)
        if not steps or any(step.name not in self._REMEMBERABLE_ACTIONS for step in steps):
            return False
        expires_at = datetime.now(UTC) + timedelta(days=30)
        try:
            for step in steps:
                capabilities.permissions.set(
                    self._permission_key(step.name, remote, session_id),
                    remote,
                    "allow",
                    expires_at,
                )
        except (OSError, ValueError):
            return False
        return True

    async def _decide_dialog(
        self,
        session_id: str,
        action_id: str,
        choice: str,
    ) -> ActionOutcome:
        dialog = self._dialogs.get(session_id)
        if dialog is None or dialog.action_id != action_id:
            return ActionOutcome(
                status=ActionStatus.REJECTED,
                message="El diálogo ya no existe, expiró o pertenece a otra sesión.",
            )
        if self._desktop_owner is not None:
            return self._blocked("Pro tiene una ventana en uso. Espera a que termine antes de actuar sobre el diálogo.")
        self._dialogs.pop(session_id, None)
        result = await self.catalog.choose_dialog_option(
            dialog.parent_handle,
            dialog.dialog_handle,
            choice,
        )
        action = self._dialog_action(dialog)
        if result.details.get("dialog_confirmation_required") is True:
            completed = ActionOutcome(
                status=ActionStatus.COMPLETED,
                message=result.message,
                action_id=action_id,
                name=ActionName.DIALOG_CHOOSE,
                risk=ActionRisk.MEDIUM,
                description=action.description,
                details={"choice": choice, "verified": True},
            )
            self.audit.record(session_id, action, completed)
            waiting = self._request_dialog(session_id, result.details.get("dialog"))
            if waiting is not None:
                return waiting
        outcome = ActionOutcome(
            status=ActionStatus.COMPLETED if result.success else ActionStatus.FAILED,
            message=result.message,
            action_id=action_id,
            name=ActionName.DIALOG_CHOOSE,
            risk=ActionRisk.MEDIUM,
            description=action.description,
            details=result.details,
        )
        self.audit.record(session_id, action, outcome)
        return outcome

    def _remember_visual_context(
        self,
        session_id: str,
        action: PreparedAction | PreparedWorkflow,
        result: ExecutionResult,
    ) -> None:
        if (
            not result.success
            or not isinstance(action, PreparedAction)
            or action.name not in self._VISUAL_ACTIONS
        ):
            return
        monitor = result.details.get("monitor", action.arguments.get("monitor", "all"))
        if not isinstance(monitor, str):
            monitor = "all"
        monitor_label = result.details.get("monitor_label")
        if not isinstance(monitor_label, str) or not monitor_label.strip():
            monitor_label = "Todas las pantallas" if monitor == "all" else f"Monitor {monitor}"
        previous = self._visual_contexts.get(session_id)
        same_focus = previous is not None and previous.monitor == monitor
        raw_elements = result.details.get("interactive_elements")
        if isinstance(raw_elements, list):
            elements = tuple(
                element.strip()[:200]
                for element in raw_elements[:12]
                if isinstance(element, str) and element.strip()
            )
        elif same_focus and previous is not None:
            elements = previous.interactive_elements
        else:
            elements = ()
        last_target = previous.last_target if same_focus and previous is not None else None
        if action.name in {ActionName.SCREEN_FIND, ActionName.SCREEN_CLICK}:
            target = result.details.get("target", action.arguments.get("target"))
            if isinstance(target, str) and target.strip():
                last_target = target.strip()[:300]
        elif action.name is ActionName.SCREEN_DESCRIBE and len(elements) == 1:
            last_target = elements[0]
        summary = next(
            (
                value.strip()[:1_200]
                for key in ("summary", "answer")
                if isinstance((value := result.details.get(key)), str) and value.strip()
            ),
            result.message[:1_200],
        )
        self._visual_contexts[session_id] = VisualSessionContext(
            monitor=monitor,
            monitor_label=monitor_label.strip()[:120],
            summary=summary,
            interactive_elements=elements,
            last_target=last_target,
            created_at=time.monotonic(),
        )
        self._visual_contexts.move_to_end(session_id)
        while len(self._visual_contexts) > max(1, self.settings.max_sessions):
            self._visual_contexts.popitem(last=False)

    async def _advance_agent_goal(
        self,
        session_id: str,
        previous: ActionOutcome,
    ) -> ActionOutcome:
        goal = self._get_agent_goal(session_id)
        if goal is None or not goal.continue_after_current:
            self._drop_agent_goal(session_id)
            return previous
        if goal.remaining_rounds <= 0 or goal.remaining_actions <= 0:
            self._drop_agent_goal(session_id)
            return replace(
                previous,
                message=(
                    f"{previous.message} Detuve el objetivo al alcanzar el límite seguro de "
                    "planificación; puedes pedirme que continúe desde este resultado."
                ),
                details={**previous.details, "agent_limit_reached": True},
            )

        observation = {
            "request": goal.original_request,
            "action": "verified-observation",
            "outcome": previous.message.strip()[:1_200],
        }
        planning_request = (
            "Continúa el objetivo original usando la observación verificada más reciente. "
            "No repitas pasos completados.\n"
            f"Objetivo original: {goal.original_request}"
        )
        decision = await self.planner.plan(
            planning_request,
            (*self._planner_context(session_id, ()), observation),
        )
        if isinstance(decision, AgentGoalComplete):
            self._drop_agent_goal(session_id)
            return replace(
                previous,
                message=decision.message,
                details={**previous.details, "agent_goal_complete": True},
            )
        if isinstance(decision, ClarificationNeeded):
            self._drop_agent_goal(session_id)
            return self._request_clarification(
                session_id,
                replace(decision, original_request=goal.original_request),
            )
        if not isinstance(decision, ActionPlan | ActionWorkflowPlan):
            self._drop_agent_goal(session_id)
            return replace(
                previous,
                message=(
                    f"{previous.message} Verifiqué ese avance, pero no pude deducir con "
                    "seguridad el siguiente paso. ¿Qué criterio quieres que use para continuar?"
                ),
                details={**previous.details, "clarification_required": True},
            )

        action_count = self._plan_size(decision)
        if action_count > goal.remaining_actions:
            self._drop_agent_goal(session_id)
            return replace(
                previous,
                message=(
                    f"{previous.message} El siguiente plan excedería el límite seguro de "
                    "acciones. Puedes pedirme que continúe desde aquí."
                ),
                details={**previous.details, "agent_limit_reached": True},
            )
        resolved = self._apply_visual_context(session_id, goal.original_request, decision)
        if resolved is None:
            self._drop_agent_goal(session_id)
            return previous
        try:
            prepared = self._prepare(resolved)
        except ActionSecurityError as exc:
            self._drop_agent_goal(session_id)
            return self._blocked(str(exc))
        except Exception as exc:
            self._drop_agent_goal(session_id)
            return ActionOutcome(
                status=ActionStatus.FAILED,
                message=f"No pude preparar el siguiente paso: {type(exc).__name__}.",
            )

        self._set_agent_goal(
            session_id,
            replace(
                goal,
                remaining_rounds=goal.remaining_rounds - 1,
                remaining_actions=goal.remaining_actions - action_count,
                continue_after_current=resolved.continue_goal,
            ),
        )
        prepared = self._apply_remote_policy(prepared, goal.remote)
        if self._needs_confirmation(prepared, goal.remote, session_id):
            return self._request_confirmation(session_id, prepared, remote=goal.remote)
        return await self._execute(session_id, prepared)

    async def _execute(
        self,
        session_id: str,
        action: PreparedAction | PreparedWorkflow,
        action_id: str | None = None,
    ) -> ActionOutcome:
        try:
            if action.name is ActionName.DEV_CODEX_TASK and self.workflows is None:
                task = asyncio.create_task(self._execute_catalog(session_id, action))
                self._pro_tasks[session_id] = task
                try:
                    result = await task
                except asyncio.CancelledError:
                    # A deliberate stop cancels the child turn, not the response to the client.
                    if asyncio.current_task().cancelling():
                        raise
                    cancelled = ActionOutcome(
                        status=ActionStatus.CANCELLED,
                        message="Detuve Jarvis Pro. Revisa la carpeta por si hay cambios parciales.",
                        action_id=action_id,
                        name=action.name,
                    )
                    self.audit.record(session_id, action, cancelled)
                    return cancelled
                finally:
                    self._pro_tasks.pop(session_id, None)
            else:
                result = await self._execute_catalog(session_id, action)
        except Exception as exc:
            result = ExecutionResult(
                False,
                f"La acción falló de forma controlada: {type(exc).__name__}.",
            )
        self._observe_execution(session_id, action, result)
        self._remember_visual_context(session_id, action, result)
        if (
            result.success
            and isinstance(action, PreparedAction)
            and action.name is ActionName.SCREEN_CLICK
            and result.details.get("pixel_confirmation_required") is True
        ):
            localized = ActionOutcome(
                status=ActionStatus.COMPLETED,
                message=result.message,
                action_id=action_id,
                name=action.name,
                risk=action.risk,
                description=action.description,
                details=result.details,
            )
            self.audit.record(session_id, action, localized)
            pointer = self.catalog.prepare(
                ActionPlan(
                    ActionName.POINTER_CLICK,
                    {"x": result.details["x"], "y": result.details["y"]},
                    source=ActionSource.CONFIRMATION,
                )
            )
            pending = self._request_confirmation(session_id, pointer)
            return replace(
                pending,
                message=(
                    f"{result.message} Necesito una segunda confirmación para hacer clic "
                    "en la posición donde quedó el cursor."
                ),
                details={
                    "cursor_moved": True,
                    "element": result.details.get("element"),
                },
            )
        if result.details.get("dialog_confirmation_required") is True:
            self._drop_agent_goal(session_id)
            waiting = self._request_dialog(session_id, result.details.get("dialog"))
            if waiting is not None:
                original = ActionOutcome(
                    status=ActionStatus.PENDING,
                    message=result.message,
                    action_id=action_id,
                    name=action.name,
                    risk=action.risk,
                    description=action.description,
                    requires_confirmation=True,
                )
                self.audit.record(session_id, action, original)
                return waiting
        outcome = ActionOutcome(
            status=ActionStatus.COMPLETED if result.success else ActionStatus.FAILED,
            message=result.message,
            action_id=action_id,
            name=action.name,
            risk=action.risk,
            description=action.description,
            details=result.details,
        )
        self.audit.record(session_id, action, outcome)
        if outcome.status is ActionStatus.COMPLETED:
            return await self._advance_agent_goal(session_id, outcome)
        self._drop_agent_goal(session_id)
        return outcome

    def offer_pro_resume(self, session_id, job, extra, *, remote=False):
        if not self.settings.safe_actions_enabled:
            raise ActionSecurityError("El motor de acciones está desactivado.")
        if job["status"] == "running":
            raise ActionSecurityError("El encargo sigue en curso.")
        action = self.catalog.prepare(ActionPlan(ActionName.DEV_CODEX_TASK, {
            "workspace": job["workspace"],
            "project": job["project"],
            "instruction": self.workflows.continuation(job, extra),
        }))
        if action.arguments["confirmed_project"] != job["location"]:
            raise ActionSecurityError("La ubicación del encargo cambió.")
        action = replace(action, arguments={**action.arguments, "previous_job": job["id"]})
        self.supersede_pending(session_id)
        return self._request_confirmation(session_id, action, remote=remote)

    async def _run_saved_pro(self, session_id, action, job):
        from pathlib import Path

        status = "failed"
        files = []
        summary = "No se pudo completar el encargo."
        try:
            project = self.capabilities.pro_project(job["workspace"], job["project"])
            if project != Path(job["location"]):
                raise ActionSecurityError("La carpeta cambió desde la confirmación.")
            before = await asyncio.to_thread(project_snapshot, project)
            outcome = await self._execute(session_id, action, job["id"])
            after = await asyncio.to_thread(project_snapshot, project)
            files = [path for path, metadata in after.items() if before.get(path) != metadata]
            summary = outcome.message
            status = "completed" if outcome.status is ActionStatus.COMPLETED else "failed"
            return replace(outcome, details={**outcome.details, "pro_job": job["id"]})
        except asyncio.CancelledError:
            status = "interrupted"
            summary = "Detuve el encargo. Revisa la carpeta por si hay cambios parciales."
            return ActionOutcome(ActionStatus.CANCELLED, summary, job["id"], action.name)
        except (OSError, ValueError) as exc:
            summary = str(exc)
            return ActionOutcome(ActionStatus.FAILED, summary, job["id"], action.name)
        finally:
            self.workflows.finish(job, status, summary, files)

    def _release_saved_pro(self, session_id, job, task):
        self._pro_tasks.pop(session_id, None)
        self._pro_locations.discard(job["location"])
        if task.cancelled():
            self.workflows.finish(job, "interrupted", "Se detuvo antes de empezar.", [])
        else:
            # Retrieve any exception even if the initiating HTTP client disconnected.
            task.exception()

    async def _execute_catalog(
        self, session_id: str, action: PreparedAction | PreparedWorkflow
    ) -> ExecutionResult:
        async with self._execution_lock:
            if self._desktop_owner is not None and any(
                step.name.value.partition(".")[0] in {
                    "app", "browser", "window", "ui", "pointer", "screen", "desktop", "screenshot",
                    "clipboard", "path", "dialog", "game",
                }
                for step in (action.steps if isinstance(action, PreparedWorkflow) else (action,))
            ):
                return ExecutionResult(False, "Pro tiene una ventana en uso. Detén el control visual o espera a que termine.")
            if getattr(self.catalog, "session_aware", False):
                return await self.catalog.execute(action, session_id=session_id)
            return await self.catalog.execute(action)

    def pro_active(self, session_id: str) -> bool:
        task = self._pro_tasks.get(session_id)
        return task is not None and not task.done()

    def stop_pro(self, session_id: str) -> bool:
        if self._desktop_owner == session_id and self._desktop_stop:
            if self._desktop_stop.is_set():
                return False
            self._desktop_stop.set()
        task = self._pro_tasks.get(session_id)
        return bool(task is not None and task.cancel())

    def desktop_status(self, session_id: str, *, local: bool) -> dict:
        visible = self._desktop_owner is not None and (local or self._desktop_owner == session_id)
        return {"active": visible, "progress": self._desktop_progress if visible else ""}

    def stop_desktop(self, session_id: str, *, local: bool) -> bool:
        owner = self._desktop_owner
        return bool(owner and (local or owner == session_id) and self.stop_pro(owner))

    async def _offer_desktop_pro(self, session_id, text, visual, pro_project, remote):
        self.supersede_pending(session_id)
        mode, title = visual
        if mode == "stop":
            stopped = self.stop_desktop(session_id, local=not remote)
            return ActionOutcome(ActionStatus.COMPLETED, "Solicité detener el encargo." if stopped else "El control visual está inactivo.")
        if mode == "ask":
            return self._blocked('Di «usa control visual en "Título exacto de la ventana" para…». Para un PDF y un borrador en Word, elige primero la carpeta en Modo Pro.')
        desktop = self.desktop_pro
        if not self.settings.safe_actions_enabled or not desktop or not desktop.codex:
            return self._blocked("El control de escritorio requiere el motor de acciones y la sesión de Codex.")
        if mode == "window" and not self.settings.vision_actions_enabled:
            return self._blocked("La visión de escritorio está desactivada.")
        if len(text) > 5000:
            return self._blocked("Reduce el encargo de escritorio a 5000 caracteres.")
        arguments = {"mode": mode, "instruction": text.strip()}
        try:
            if mode == "window":
                window = await asyncio.to_thread(desktop.io.resolve, title)
                arguments["window"] = asdict(window)
                description = f"Observar «{window.title}» y navegar dentro de esa ventana. Encargo: {text.strip()}"
            else:
                project = await asyncio.to_thread(desktop.project, pro_project or "")
                pdf = await asyncio.to_thread(desktop.resolve_pdf, project, text)
                version = await asyncio.to_thread(fingerprint, pdf)
                arguments.update(project=pro_project, pdf=pdf.name, confirmed_project=str(project), pdf_version=version)
                description = f"Leer «{pdf.name}» y guardar un DOCX nuevo en «{project}». Encargo: {text.strip()}"
        except (RuntimeError, ValueError, OSError) as exc:
            return self._blocked(str(exc))
        return self._request_confirmation(session_id, PreparedAction(
            ActionName.DESKTOP_PRO, arguments, ActionRisk.HIGH, description, ActionSource.DETERMINISTIC,
        ), remote=remote)

    async def _run_desktop_pro(self, pending, stop):
        def progress(message):
            self._desktop_progress = message
        try:
            result = await self.desktop_pro.run(pending.action.arguments, stop, progress)
            outcome = ActionOutcome(
                ActionStatus.COMPLETED if result.success else ActionStatus.FAILED,
                result.message, pending.action_id, ActionName.DESKTOP_PRO, ActionRisk.HIGH,
                details=result.details,
            )
        except asyncio.CancelledError:
            outcome = ActionOutcome(ActionStatus.CANCELLED, "Encargo de escritorio detenido.", pending.action_id, ActionName.DESKTOP_PRO)
        self.audit.record(pending.session_id, pending.action, outcome)
        return outcome

    def _release_desktop_pro(self, session_id, task):
        self._pro_tasks.pop(session_id, None)
        self._desktop_owner = None
        self._desktop_stop = None
        self._desktop_progress = ""
        if not task.cancelled():
            task.exception()

    def _observe_execution(
        self,
        session_id: str,
        action: PreparedAction | PreparedWorkflow,
        result: ExecutionResult,
    ) -> None:
        if not result.success:
            return
        name = action.name
        if name in {
            ActionName.CLIPBOARD_READ,
            ActionName.CLIPBOARD_ANALYZE,
            ActionName.DEV_INSPECT,
            ActionName.DEV_SEARCH,
            ActionName.UI_TYPE,
            ActionName.BROWSER_FILL,
        }:
            return
        ttl = 300.0
        if name in {ActionName.WINDOW_LIST, ActionName.WINDOW_CURRENT, ActionName.SYSTEM_STATUS}:
            ttl = 30.0
        elif name in {ActionName.VOLUME_GET, ActionName.VOLUME_SET, ActionName.VOLUME_CHANGE}:
            ttl = 45.0
        elif name in self._VISUAL_ACTIONS or name is ActionName.SCREEN_LIST:
            ttl = 120.0
        elif name is ActionName.APPA_BRIEFING or name.value.split(".", 1)[0] in {
            "task",
            "project",
            "calendar",
            "inbox",
            "focus",
        }:
            ttl = 180.0
        if name in self._VISUAL_ACTIONS:
            value: object = {
                key: result.details.get(key)
                for key in (
                    "monitor",
                    "monitor_label",
                    "summary",
                    "answer",
                    "target",
                    "interactive_elements",
                )
                if result.details.get(key) is not None
            }
        else:
            value = result.details or {"message": result.message[:1_200]}
        try:
            self.agent_state.observe(
                session_id,
                name.value,
                value,
                source=f"trusted-action:{name.value}",
                ttl_seconds=ttl,
                confidence=1.0,
            )
        except Exception:
            # Evidence improves planning, but cannot turn a safe action into a failure.
            return

    def reset(self, session_id: str) -> None:
        self.stop_pro(session_id)
        self._pending.pop(session_id, None)
        self._dialogs.pop(session_id, None)
        self._visual_contexts.pop(session_id, None)
        self._agent_contexts.pop(session_id, None)
        self._clarifications.pop(session_id, None)
        self._drop_agent_goal(session_id)
        self.agent_state.clear_session(session_id)

    def emergency_stop(self, session_id: str) -> dict[str, int]:
        self.stop_pro(session_id)
        cancelled_actions = int(self._pending.pop(session_id, None) is not None)
        cancelled_dialogs = int(self._dialogs.pop(session_id, None) is not None)
        cancelled_clarifications = int(self._clarifications.pop(session_id, None) is not None)
        cancelled_agent_goals = int(self._drop_agent_goal(session_id) is not None)
        return {
            "pending_actions": cancelled_actions,
            "pending_dialogs": cancelled_dialogs,
            "pending_clarifications": cancelled_clarifications,
            "active_agent_goals": cancelled_agent_goals,
        }

    def pending_for(self, session_id: str) -> ActionOutcome | None:
        self._prune_pending()
        dialog = self._dialogs.get(session_id)
        if dialog is not None:
            return self._dialog_outcome(dialog, prefix="Hay un diálogo esperando tu decisión.")
        pending = self._pending.get(session_id)
        if pending is None:
            return None
        return self._confirmation_outcome(pending)

    def recent_audit(self, limit: int = 30):
        return self.audit.recent(limit)

    async def close(self) -> None:
        tasks = tuple(self._pro_tasks.items())
        for session_id, _task in tasks:
            self.stop_pro(session_id)
        await asyncio.gather(*(task for _, task in tasks), return_exceptions=True)
        close_planner = getattr(self.planner, "close", None)
        if callable(close_planner):
            await close_planner()
        await self.catalog.close()
