from __future__ import annotations

import re
import time
import unicodedata
from dataclasses import dataclass, field
from uuid import uuid4


def _normalize(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text.casefold())
    return "".join(char for char in normalized if not unicodedata.combining(char))


@dataclass(slots=True)
class WakeDecision:
    accepted: bool
    activated: bool = False
    needs_command: bool = False
    command: str = ""
    ended: bool = False


@dataclass(slots=True)
class WakeGate:
    wake_word: str
    window_seconds: int = 10
    max_sessions: int = 64
    conversation_seconds: int = 45
    _armed_until: dict[str, float] = field(default_factory=dict)
    _playback: dict[str, tuple[str, float]] = field(default_factory=dict)
    _revisions: dict[str, str] = field(default_factory=dict)

    @staticmethod
    def wants_to_end(text: str) -> bool:
        normalized = re.sub(r"[^\w]+", " ", _normalize(text)).strip()
        return normalized.removesuffix(" por favor") in {
            "deja de escuchar",
            "termina la conversacion",
            "cierra la conversacion",
            "modo espera",
            "vuelve a esperar",
            "eso es todo",
            "gracias eso es todo",
        }

    def _address(self, text: str) -> re.Match[str] | None:
        return re.match(
            rf"^[¿¡\s]*(?:(?:oye|hey|hola|que mas)[,\s]+)?{self._wake_pattern()}\b",
            _normalize(text),
        )

    def end_requested(self, transcript: str) -> bool:
        match = self._address(transcript)
        return self.wants_to_end(transcript[match.end() :] if match else transcript)

    def _wake_pattern(self) -> str:
        normalized = _normalize(self.wake_word)
        variants = {normalized}
        if normalized == "jarvis":
            # Faster Whisper commonly maps the Spanish /x/ onset in "Jarvis" to one of
            # these rare spellings. Keep the list explicit so ordinary near-matches such as
            # "Carlos" or the name "Travis" never activate the assistant.
            variants.update({"carvis", "garvis", "harvis", "yarvis", "harbis", "harbys"})
        alternatives = sorted(variants, key=len, reverse=True)
        return "(?:" + "|".join(re.escape(item) for item in alternatives) + ")"

    def evaluate(
        self,
        session_id: str,
        transcript: str,
        require_wake_word: bool,
        now: float | None = None,
    ) -> WakeDecision:
        text = transcript.strip()
        if not text:
            return WakeDecision(accepted=False)
        if not require_wake_word:
            return WakeDecision(accepted=True, command=text)

        current_time = time.monotonic() if now is None else now
        expired_sessions = [
            key
            for key, deadline in self._armed_until.items()
            if current_time >= max(deadline, self._playback.get(key, ("", 0))[1])
        ]
        for key in expired_sessions:
            self.reset(key)
        armed = self._armed_until.get(session_id, 0) > current_time

        match = self._address(text)
        if match is None and not armed:
            return WakeDecision(accepted=False)

        command = text[match.end() :].lstrip(" ,.:;!?-\u2014") if match else text
        if self.wants_to_end(command):
            self.reset(session_id)
            return WakeDecision(accepted=True, ended=True)
        # A new utterance invalidates a late playback acknowledgement from its predecessor.
        self._playback.pop(session_id, None)
        if not command:
            self._arm(session_id, current_time + self.window_seconds)
            return WakeDecision(
                accepted=True,
                activated=True,
                needs_command=True,
            )
        self._arm(session_id, current_time + self.conversation_seconds)
        return WakeDecision(
            accepted=True,
            activated=match is not None,
            command=command,
        )

    def _arm(self, session_id: str, deadline: float) -> None:
        if session_id not in self._armed_until and len(self._armed_until) >= max(
            1, self.max_sessions
        ):
            self.reset(min(self._armed_until, key=self._armed_until.__getitem__))
        self._armed_until[session_id] = deadline

    def responded(
        self, session_id: str, *, wake_only: bool = False, now: float | None = None
    ) -> str:
        if session_id not in self._armed_until:
            return ""
        current = time.monotonic() if now is None else now
        token = uuid4().hex
        self._playback[session_id] = token, current + 120
        self._arm(
            session_id, current + (self.window_seconds if wake_only else self.conversation_seconds)
        )
        return token

    def playback_finished(self, session_id: str, token: str, *, now: float | None = None) -> bool:
        current = time.monotonic() if now is None else now
        pending, expires = self._playback.get(session_id, ("", 0))
        if not token or token != pending or current >= expires:
            return False
        self._playback.pop(session_id)
        self._arm(session_id, current + self.conversation_seconds)
        return True

    def reset(self, session_id: str) -> None:
        self._armed_until.pop(session_id, None)
        self._playback.pop(session_id, None)

    def revision(self, session_id: str) -> str:
        return self._revisions.get(session_id, "")

    def invalidate(self, session_id: str) -> None:
        self.reset(session_id)
        self._revisions.pop(session_id, None)
        self._revisions[session_id] = uuid4().hex
        if len(self._revisions) > max(1, self.max_sessions) * 2:
            self._revisions.pop(next(iter(self._revisions)))

    def is_armed(self, session_id: str, now: float | None = None) -> bool:
        return self._armed_until.get(session_id, 0) > (time.monotonic() if now is None else now)

    def awaiting_playback(self, session_id: str) -> bool:
        return self._playback.get(session_id, ("", 0))[1] > time.monotonic()
