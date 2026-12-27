from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any


class ActionName(StrEnum):
    APP_OPEN = "app.open"
    APP_LIST = "app.list"
    BROWSER_OPEN = "browser.open"
    BROWSER_SEARCH = "browser.search"
    BROWSER_BACK = "browser.back"
    BROWSER_FORWARD = "browser.forward"
    BROWSER_REFRESH = "browser.refresh"
    BROWSER_NEW_TAB = "browser.new_tab"
    BROWSER_LIST_TABS = "browser.list_tabs"
    BROWSER_SWITCH_TAB = "browser.switch_tab"
    BROWSER_CLOSE_TAB = "browser.close_tab"
    BROWSER_READ = "browser.read"
    BROWSER_CLICK = "browser.click"
    BROWSER_FILL = "browser.fill"
    BROWSER_OPEN_RESULT = "browser.open_result"
    VOLUME_SET = "volume.set"
    VOLUME_CHANGE = "volume.change"
    VOLUME_MUTE = "volume.mute"
    VOLUME_GET = "volume.get"
    MEDIA_PLAY_PAUSE = "media.play_pause"
    SPOTIFY_PLAY = "spotify.play"
    MEDIA_NEXT = "media.next"
    MEDIA_PREVIOUS = "media.previous"
    MEDIA_STOP = "media.stop"
    WINDOW_LIST = "window.list"
    WINDOW_FOCUS = "window.focus"
    WINDOW_MINIMIZE = "window.minimize"
    WINDOW_MAXIMIZE = "window.maximize"
    WINDOW_RESTORE = "window.restore"
    WINDOW_CLOSE = "window.close"
    WINDOW_CURRENT = "window.current"
    UI_INSPECT = "ui.inspect"
    UI_CLICK = "ui.click"
    UI_TYPE = "ui.type"
    UI_HOTKEY = "ui.hotkey"
    UI_KEY = "ui.key"
    POINTER_CLICK = "pointer.click"
    POINTER_SCROLL = "pointer.scroll"
    SCREENSHOT_TAKE = "screenshot.take"
    SCREEN_LIST = "screen.list"
    SCREEN_DESCRIBE = "screen.describe"
    SCREEN_ASK = "screen.ask"
    SCREEN_FIND = "screen.find"
    SCREEN_CLICK = "screen.click"
    DESKTOP_SHOW = "desktop.show"
    CLIPBOARD_READ = "clipboard.read"
    CLIPBOARD_WRITE = "clipboard.write"
    CLIPBOARD_ANALYZE = "clipboard.analyze"
    SYSTEM_STATUS = "system.status"
    FILE_SEARCH = "file.search"
    PERSONAL_SEARCH = "personal.search"
    PATH_OPEN = "path.open"
    PATH_OPEN_FOLDER = "path.open_folder"
    SKILL_LIST = "skill.list"
    SKILL_RUN = "skill.run"
    TASK_LIST = "task.list"
    TASK_CREATE = "task.create"
    TASK_COMPLETE = "task.complete"
    PROJECT_LIST = "project.list"
    PROJECT_CREATE = "project.create"
    CALENDAR_LIST = "calendar.list"
    CALENDAR_CREATE = "calendar.create"
    INBOX_LIST = "inbox.list"
    INBOX_CAPTURE = "inbox.capture"
    FOCUS_STATUS = "focus.status"
    FOCUS_START = "focus.start"
    APPA_BRIEFING = "appa.briefing"
    MAIL_SEARCH = "mail.search"
    MAIL_REPLY = "mail.reply"
    GOOGLE_CALENDAR_UPDATE = "google_calendar.update"
    REMINDER_LIST = "reminder.list"
    REMINDER_CREATE = "reminder.create"
    REMINDER_CANCEL = "reminder.cancel"
    ACTION_HISTORY = "action.history"
    ACTION_UNDO = "action.undo"
    KNOWLEDGE_LIST = "knowledge.list"
    KNOWLEDGE_SEARCH = "knowledge.search"
    KNOWLEDGE_ADD_ATTACHMENT = "knowledge.add_attachment"
    ATTACHMENT_LIST = "attachment.list"
    PERMISSION_LIST = "permission.list"
    PERMISSION_FORGET = "permission.forget"
    DEV_LIST = "dev.list"
    DEV_INSPECT = "dev.inspect"
    DEV_SEARCH = "dev.search"
    DEV_TEST = "dev.test"
    DEV_CREATE_FOLDER = "dev.create_folder"
    DEV_CREATE_PROJECT = "dev.create_project"
    DEV_CODEX_TASK = "dev.codex_task"
    DESKTOP_PRO = "desktop.pro"
    GAME_LIST = "game.list"
    GAME_LAUNCH = "game.launch"
    DIALOG_CHOOSE = "dialog.choose"
    WORKFLOW_RUN = "workflow.run"


class ActionRisk(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    BLOCKED = "blocked"


class ActionStatus(StrEnum):
    COMPLETED = "completed"
    PENDING = "pending"
    REJECTED = "rejected"
    BLOCKED = "blocked"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ActionSource(StrEnum):
    DETERMINISTIC = "deterministic"
    LOCAL_MODEL = "local-model"
    CODEX = "codex"
    CONFIRMATION = "confirmation"
    API = "api"


@dataclass(frozen=True, slots=True)
class ActionPlan:
    name: ActionName
    arguments: dict[str, Any] = field(default_factory=dict)
    source: ActionSource = ActionSource.DETERMINISTIC
    confidence: float = 1.0
    continue_goal: bool = False


@dataclass(frozen=True, slots=True)
class ActionWorkflowPlan:
    steps: tuple[ActionPlan, ...]
    source: ActionSource = ActionSource.DETERMINISTIC
    confidence: float = 1.0
    continue_goal: bool = False


@dataclass(frozen=True, slots=True)
class BlockedIntent:
    reason: str


@dataclass(frozen=True, slots=True)
class ClarificationNeeded:
    question: str
    original_request: str = ""
    confidence: float = 1.0


@dataclass(frozen=True, slots=True)
class ConversationalIntent:
    """The planner explicitly ruled out a tool request, rather than failing to plan."""


@dataclass(frozen=True, slots=True)
class AgentGoalComplete:
    message: str
    confidence: float = 1.0


@dataclass(frozen=True, slots=True)
class PreparedAction:
    name: ActionName
    arguments: dict[str, Any]
    risk: ActionRisk
    description: str
    source: ActionSource


@dataclass(frozen=True, slots=True)
class PreparedWorkflow:
    steps: tuple[PreparedAction, ...]
    risk: ActionRisk
    description: str
    source: ActionSource
    name: ActionName = ActionName.WORKFLOW_RUN

    @property
    def arguments(self) -> dict[str, Any]:
        return {
            "steps": [{"name": step.name.value, "arguments": step.arguments} for step in self.steps]
        }


@dataclass(frozen=True, slots=True)
class ActionOutcome:
    status: ActionStatus
    message: str
    action_id: str | None = None
    name: ActionName | None = None
    risk: ActionRisk | None = None
    description: str | None = None
    requires_confirmation: bool = False
    details: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class PendingAction:
    action_id: str
    session_id: str
    action: PreparedAction | PreparedWorkflow
    created_at: float
    expires_at: float
    remote: bool = False


@dataclass(frozen=True, slots=True)
class PendingDialog:
    action_id: str
    session_id: str
    parent_handle: int
    dialog_handle: int
    title: str
    message: str
    options: tuple[str, ...]
    created_at: float


@dataclass(frozen=True, slots=True)
class ExecutionResult:
    success: bool
    message: str
    details: dict[str, Any] = field(default_factory=dict)
