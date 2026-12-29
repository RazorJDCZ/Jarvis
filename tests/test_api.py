import json
import sqlite3
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from jarvis.actions.models import ExecutionResult
from jarvis.config import Settings
from jarvis.main import create_app, safe_audio_suffix, valid_session_id


def fallback_settings(**overrides: object) -> Settings:
    return Settings(
        brain_mode="fallback",
        safe_actions_enabled=False,
        action_model_planning=False,
        memory_enabled=False,
        adaptive_resources=False,
        voice_preload=False,
        **overrides,
    )


def test_health_and_ui_are_available() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        health = client.get("/api/health")
        index = client.get("/")
        organizer = client.get("/organizer")
        manifest = client.get("/manifest.webmanifest")
        service_worker = client.get("/service-worker.js")
        app_script = client.get("/static/app.js")
        stylesheet = client.get("/static/styles.css")
        icon = client.get("/static/icon.svg")
        openapi = client.get("/api/openapi.json")

    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert health.json()["brain"]["available"] is True
    assert "actions" in health.json()
    assert "vision" in health.json()
    assert "memory" in health.json()
    assert index.status_code == 200
    assert "JARVIS // Neural Interface" in index.text
    assert 'id="neuralField"' in index.text
    assert 'id="monitorFocus"' in index.text
    assert "CODEX // CHATGPT" in index.text
    assert "HYBRID PRIVATE" in index.text
    assert "agent-v9" in index.text
    assert "styles.css?v=agent-v21" in index.text
    assert "app.js?v=agent-v29" in index.text
    assert 'id="serviceUsageStrip"' in index.text
    assert 'href="/organizer#consumption"' in index.text
    assert 'id="serviceUsageGrid"' not in index.text
    assert organizer.status_code == 200
    assert 'id="consumption" data-mobile-view="consumption"' in organizer.text
    assert 'id="serviceUsageGrid"' in organizer.text
    assert 'id="notificationCenterDialog"' in index.text
    assert 'id="notificationCenterButton"' in index.text
    assert "assistant.js?v=assistant-v11" in index.text
    assert manifest.status_code == 200
    assert service_worker.status_code == 200
    assert "javascript" in service_worker.headers["content-type"]
    assert "jarvis-assistant-interface-v54" in service_worker.text
    assert "/static/usage.js?v=2" in service_worker.text
    assert "client.navigate(client.url)" in service_worker.text
    assert app_script.status_code == 200
    assert "unlockNeuralAudioPlayback" in app_script.text
    assert "renderNotificationCenter" in app_script.text
    assert "include_acknowledged: true" in app_script.text
    assert 'addMessage("system", title' not in app_script.text
    assert "window.jarvisMobileVoice" in app_script.text
    assert "for (const track of this.stream?.getTracks?.() || []) track.stop()" in app_script.text
    assert "if (document.hidden) {" in app_script.text
    assert "window.__JARVIS_DESKTOP__" in app_script.text
    assert "disableHandsFreeMode(false)" in app_script.text
    assert "neuralAudioElement" in app_script.text
    assert "height: clamp(610px" in stylesheet.text
    assert "overflow-y: auto" in stylesheet.text
    assert "scrollbar-gutter: stable" in stylesheet.text
    assert "@media (prefers-reduced-motion: reduce)" in stylesheet.text
    assert icon.status_code == 200
    assert openapi.status_code == 200
    assert openapi.json()["info"]["title"] == "Jarvis Hybrid Core"
    assert index.headers["x-content-type-options"] == "nosniff"
    assert index.headers["cache-control"] == "no-cache, no-store, must-revalidate"
    assert "frame-ancestors 'none'" in index.headers["content-security-policy"]


def test_fallback_conversation() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        response = client.post(
            "/api/chat",
            json={"message": "Hola Jarvis", "session_id": "test"},
        )

    assert response.status_code == 200
    assert response.json()["provider"] == "fallback"
    assert "Juan Diego" in response.json()["response"]


def test_feedback_is_saved_locally_without_external_service(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    with TestClient(app) as client:
        response = client.post(
            "/api/feedback",
            json={
                "session_id": "local-feedback",
                "trace_id": "trace-12345678",
                "rating": 1,
                "category": "conversation",
            },
        )

    assert response.status_code == 204
    database = sqlite3.connect(tmp_path / ".data" / "agent-feedback.sqlite3")
    try:
        row = database.execute(
            "SELECT trace_id, rating, category FROM agent_feedback"
        ).fetchone()
    finally:
        database.close()
    assert row == ("trace-12345678", 1, "conversation")


def test_deep_analysis_confirmation_round_trip_through_chat_api(tmp_path: Path) -> None:
    settings = fallback_settings(project_root=tmp_path, information_verification_enabled=False)
    settings.user_profile_path.parent.mkdir(parents=True, exist_ok=True)
    settings.user_profile_path.write_text(
        json.dumps({"degree": "Carrera de ejemplo", "goals": ["Aprender programación"]}),
        encoding="utf-8",
    )
    app = create_app(settings)
    with TestClient(app) as client:
        offer = client.post(
            "/api/chat",
            json={"message": "Analiza mis objetivos profesionales", "session_id": "deep-api"},
        )
        answer = client.post(
            "/api/chat",
            json={"message": "Sí, profundiza", "session_id": "deep-api"},
        )

    assert offer.status_code == 200
    assert offer.json()["provider"] == "analysis-confirmation"
    assert answer.status_code == 200
    assert answer.json()["provider"] == "personal-analysis"
    assert "crecimiento intelectual y profesional" in answer.json()["response"]
    assert len(answer.json()["response"].split("\n\n")) == 6


def test_safe_command_uses_deterministic_provider() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        response = client.post(
            "/api/chat",
            json={"message": "¿Qué hora es?", "session_id": "safe-test"},
        )

    assert response.status_code == 200
    assert response.json()["provider"] == "safe-command"
    assert response.json()["response"].startswith("Son las ")


def test_memory_persists_across_app_restart_and_is_reported_in_health(tmp_path: Path) -> None:
    settings = Settings(
        project_root=tmp_path,
        brain_mode="fallback",
        safe_actions_enabled=False,
        action_model_planning=False,
        information_verification_enabled=False,
        memory_enabled=True,
        voice_preload=False,
    )
    first_app = create_app(settings)
    with TestClient(first_app) as client:
        remembered = client.post(
            "/api/chat",
            json={
                "message": "Recuerda que mi color favorito es el azul",
                "session_id": "memory-a",
            },
        )
        health = client.get("/api/health")

    second_app = create_app(settings)
    with TestClient(second_app) as client:
        recalled = client.post(
            "/api/chat",
            json={"message": "¿Qué recuerdas de mí?", "session_id": "memory-b"},
        )

    assert remembered.json()["provider"] == "local-memory"
    assert health.json()["memory"]["available"] is True
    assert "1 recuerdo;" in health.json()["memory"]["detail"]
    assert recalled.json()["provider"] == "local-memory"
    assert "color favorito" in recalled.json()["response"]


def test_cross_origin_browser_request_is_rejected() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        rejected = client.post(
            "/api/chat",
            headers={"Origin": "https://malicious.example"},
            json={"message": "abre la calculadora", "session_id": "safe-test"},
        )
        accepted = client.post(
            "/api/chat",
            headers={"Origin": "http://127.0.0.1:8765"},
            json={"message": "dime la hora", "session_id": "safe-test"},
        )

    assert rejected.status_code == 403
    assert accepted.status_code == 200


def test_low_risk_action_returns_verified_metadata(tmp_path: Path) -> None:
    app = create_app(
        Settings(
            project_root=tmp_path,
            brain_mode="fallback",
            action_model_planning=False,
            voice_preload=False,
        )
    )
    app.state.action_engine.catalog.execute = AsyncMock(
        return_value=ExecutionResult(True, "Calculadora verificada", {"verified": True})
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/chat",
            json={"message": "abre la calculadora", "session_id": "action-test"},
        )

    payload = response.json()
    assert response.status_code == 200
    assert payload["provider"] == "action-engine"
    assert payload["action"]["status"] == "completed"
    assert payload["action"]["details"]["verified"] is True


def test_volume_question_never_reaches_conversational_brain(tmp_path: Path) -> None:
    app = create_app(
        Settings(
            project_root=tmp_path,
            brain_mode="fallback",
            action_model_planning=False,
            memory_enabled=False,
            voice_preload=False,
        )
    )
    app.state.action_engine.catalog.execute = AsyncMock(
        return_value=ExecutionResult(True, "El volumen actual es 42 por ciento.")
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/chat",
            json={"message": "Jarvis, dime el volumen actual", "session_id": "volume-test"},
        )

    payload = response.json()
    assert response.status_code == 200
    assert payload["provider"] == "action-engine"
    assert payload["action"]["name"] == "volume.get"
    assert payload["response"] == "El volumen actual es 42 por ciento."


def test_sensitive_action_requires_and_accepts_confirmation(tmp_path: Path) -> None:
    app = create_app(
        Settings(
            project_root=tmp_path,
            brain_mode="fallback",
            action_model_planning=False,
            voice_preload=False,
            local_trusted_actions=False,
        )
    )
    app.state.action_engine.catalog.execute = AsyncMock(
        return_value=ExecutionResult(True, "Clic verificado")
    )

    with TestClient(app) as client:
        requested = client.post(
            "/api/chat",
            json={"message": "haz clic en Aceptar", "session_id": "action-test"},
        )
        pending = requested.json()["action"]
        decided = client.post(
            "/api/actions/decision",
            json={
                "session_id": "action-test",
                "action_id": pending["action_id"],
                "approve": True,
            },
        )
        audit = client.get("/api/actions/audit?limit=10")

    assert pending["status"] == "pending"
    assert pending["requires_confirmation"] is True
    assert decided.status_code == 200
    assert decided.json()["action"]["status"] == "completed"
    assert len(audit.json()["entries"]) == 2


def test_action_decision_cannot_cross_sessions(tmp_path: Path) -> None:
    app = create_app(
        Settings(
            project_root=tmp_path,
            brain_mode="fallback",
            action_model_planning=False,
            voice_preload=False,
            local_trusted_actions=False,
        )
    )
    with TestClient(app) as client:
        requested = client.post(
            "/api/chat",
            json={"message": "cierra la ventana de Paint", "session_id": "owner"},
        ).json()
        response = client.post(
            "/api/actions/decision",
            json={
                "session_id": "attacker",
                "action_id": requested["action"]["action_id"],
                "approve": True,
            },
        )

    assert response.status_code == 200
    assert response.json()["action"]["status"] == "rejected"


def test_dialog_choice_endpoint_requires_and_executes_explicit_option(tmp_path: Path) -> None:
    app = create_app(
        Settings(
            project_root=tmp_path,
            brain_mode="fallback",
            action_model_planning=False,
            voice_preload=False,
        )
    )
    pending = app.state.action_engine._request_dialog(
        "dialog-owner",
        {
            "parent_handle": 10,
            "dialog_handle": 20,
            "title": "Bloc de notas",
            "message": "¿Quieres guardar los cambios?",
            "options": ["Guardar", "No guardar", "Cancelar"],
        },
    )
    app.state.action_engine.catalog.choose_dialog_option = AsyncMock(
        return_value=ExecutionResult(
            True,
            "Elegí No guardar.",
            {"choice": "No guardar", "verified": True},
        )
    )

    with TestClient(app) as client:
        ambiguous = client.post(
            "/api/actions/decision",
            json={
                "session_id": "dialog-owner",
                "action_id": pending.action_id,
                "approve": True,
            },
        )
        decided = client.post(
            "/api/actions/decision",
            json={
                "session_id": "dialog-owner",
                "action_id": pending.action_id,
                "choice": "No guardar",
            },
        )

    assert ambiguous.json()["action"]["status"] == "pending"
    assert decided.json()["action"]["status"] == "completed"
    assert decided.json()["action"]["details"]["choice"] == "No guardar"


@pytest.mark.parametrize("session_id", ["con espacio", "../escape", "", "x" * 129])
def test_chat_rejects_invalid_session_ids(session_id: str) -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        response = client.post(
            "/api/chat",
            json={"message": "hola", "session_id": session_id},
        )

    expected = 422 if session_id in {"", "x" * 129} else 400
    assert response.status_code == expected


def test_chat_rejects_empty_and_oversized_messages() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        empty = client.post("/api/chat", json={"message": "", "session_id": "a"})
        whitespace = client.post("/api/chat", json={"message": "   ", "session_id": "a"})
        oversized = client.post(
            "/api/chat",
            json={"message": "x" * 8_001, "session_id": "a"},
        )

    assert empty.status_code == 422
    assert whitespace.status_code == 422
    assert oversized.status_code == 422


def test_conversation_can_be_reset() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        client.post("/api/chat", json={"message": "hola", "session_id": "reset-me"})
        response = client.delete("/api/conversation/reset-me")

    assert response.status_code == 204
    assert "reset-me" not in app.state.conversation._history


def test_reset_rejects_invalid_session_id() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        response = client.delete("/api/conversation/con%20espacio")

    assert response.status_code == 400


def test_empty_and_oversized_audio_are_rejected(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path, max_audio_bytes=8))
    with TestClient(app) as client:
        empty = client.post(
            "/api/voice/utterance",
            data={"session_id": "voice"},
            files={"audio": ("empty.wav", b"", "audio/wav")},
        )
        oversized = client.post(
            "/api/voice/utterance",
            data={"session_id": "voice"},
            files={"audio": ("large.wav", b"123456789", "audio/wav")},
        )

    assert empty.status_code == 400
    assert oversized.status_code == 413


def test_voice_pipeline_cleans_temporary_audio(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    app.state.brain.release = AsyncMock(return_value=True)
    app.state.transcriber.transcribe = AsyncMock(return_value=("dime la hora", "es"))

    with TestClient(app) as client:
        response = client.post(
            "/api/voice/utterance",
            data={"session_id": "voice", "wake_mode": "false"},
            files={"audio": ("voice.wav", b"not-real-but-mocked", "audio/wav")},
        )
        app.state.brain.release.assert_awaited_once()

    assert response.status_code == 200
    assert response.json()["accepted"] is True
    assert response.json()["provider"] == "safe-command"
    assert list((tmp_path / ".data" / "tmp").iterdir()) == []


def test_voice_wake_mode_ignores_unaddressed_speech(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    app.state.transcriber.transcribe = AsyncMock(return_value=("esto no era para ti", "es"))

    with TestClient(app) as client:
        response = client.post(
            "/api/voice/utterance",
            data={"session_id": "voice", "wake_mode": "true"},
            files={"audio": ("voice.wav", b"mock", "audio/wav")},
        )

    assert response.status_code == 200
    assert response.json()["accepted"] is False
    assert response.json()["response"] is None


def test_ambient_voice_follows_up_and_closes_across_stream_and_turn_endpoints(tmp_path: Path):
    app = create_app(fallback_settings(project_root=tmp_path))
    app.state.transcriber.transcribe = AsyncMock(side_effect=[
        ("Oye Jarvis, dime la hora", "es"),
        ("Dime la fecha", "es"),
        ("Gracias, eso es todo.", "es"),
        ("Dime la hora", "es"),
    ])
    app.state.wake_detector.detects = AsyncMock(return_value=True)
    with TestClient(app) as client:
        def voice(path):
            return client.post(path, data={
                "session_id": "ambient-pc", "wake_mode": "true", "wake_fast": "true",
            }, files={"audio": ("voice.wav", b"fixture", "audio/wav")})

        opened = voice("/api/voice/utterance").json()
        assert opened["accepted"] and opened["activated"]
        assert opened["ambient_state"] == "conversation" and opened["ambient_seconds"] == 45
        token = opened["ambient_token"]
        playback = "/api/voice/ambient/playback"
        assert not client.post(playback, json={"session_id": "other", "token": token}).json()["active"]
        assert client.post(playback, json={"session_id": "ambient-pc", "token": token}).json()["active"]
        follow_up = json.loads(voice("/api/voice/stream").text.splitlines()[-1])
        assert follow_up["event"] == "done" and follow_up["accepted"] and not follow_up["activated"]
        assert follow_up["response"]
        assert app.state.wake_detector.detects.await_count == 1
        ended = voice("/api/voice/utterance").json()
        assert ended["ambient_state"] == "ended"
        assert not client.post(playback, json={"session_id": "ambient-pc", "token": follow_up["ambient_token"]}).json()["active"]
        assert not voice("/api/voice/utterance").json()["accepted"]
        assert app.state.wake_detector.detects.await_count == 2


def test_voice_close_invalidates_inflight_transcription_and_playback_request(tmp_path: Path):
    app = create_app(fallback_settings(project_root=tmp_path))
    gate = app.state.wake_gate
    gate.evaluate("pc", "Jarvis", True)
    token = gate.responded("pc")

    async def late_transcription(_):
        gate.invalidate("pc")  # The microphone was switched off while Whisper was running.
        return "Jarvis, dime la hora", "es"

    app.state.transcriber.transcribe = AsyncMock(side_effect=late_transcription)
    with TestClient(app) as client:
        late = client.post("/api/voice/utterance", data={"session_id": "pc", "wake_mode": "true"},
                           files={"audio": ("voice.wav", b"fixture", "audio/wav")}).json()
        assert not late["accepted"]
        assert not client.post("/api/voice/ambient/playback", json={"session_id": "pc", "token": token}).json()["active"]
        assert client.post("/api/voice/ambient/close", json={"session_id": "pc"}).json()["closed"]


def test_ambient_interruption_can_close_conversation_without_repeating_name(tmp_path: Path):
    app = create_app(fallback_settings(project_root=tmp_path))
    gate = app.state.wake_gate
    app.state.transcriber.transcribe = AsyncMock(side_effect=[
        ("Deja de escuchar", "es"),
        ("Jarvis, deja de escuchar.", "es"),
    ])
    with TestClient(app) as client:
        def interrupt():
            return client.post("/api/voice/interrupt", data={"session_id": "pc"},
                               files={"audio": ("voice.wav", b"fixture", "audio/wav")}).json()

        assert not interrupt()["interrupted"]
        gate.evaluate("pc", "Jarvis, dime la hora", True)
        token = gate.responded("pc")
        result = interrupt()
        assert result["ambient_ended"] and result["interrupted"]
        assert not gate.is_armed("pc") and not gate.playback_finished("pc", token)


def test_pro_location_and_requests_from_chat_and_voice(tmp_path: Path) -> None:
    projects = tmp_path / "verano_2026"
    project = projects / "Apuntes"
    project.mkdir(parents=True)
    core = tmp_path / "Jarvis"
    core.mkdir()
    app = create_app(Settings(
        project_root=core, workspace_roots=str(projects), brain_mode="fallback",
        safe_actions_enabled=True, action_model_planning=False,
    ))
    instruction = "Prepara una guía de Física"
    app.state.transcriber.transcribe = AsyncMock(return_value=(instruction, "es"))
    with TestClient(app) as client:
        assert client.post("/api/pro/location", json={"project": ".."}).status_code == 400
        location = client.post("/api/pro/location", json={"project": "Apuntes"})
        assert location.json()["location"] == str(project)
        missing = client.post("/api/chat", json={"message": instruction, "pro_project": ""})
        assert "Configurar ubicación" in missing.json()["response"]
        chat = client.post("/api/chat", json={
            "message": instruction, "pro_project": "Apuntes", "session_id": "text",
        })
        voice = client.post("/api/voice/stream", data={
            "session_id": "voice", "pro_mode": "true", "pro_project": "Apuntes",
        }, files={"audio": ("voice.wav", b"mock", "audio/wav")})
    done = next(event for event in map(json.loads, voice.text.splitlines()) if event["event"] == "done")
    for action in (chat.json()["action"], done["action"]):
        assert action["name"] == "dev.codex_task"
        assert action["requires_confirmation"]
        assert instruction in action["description"]
        assert str(project) in action["description"]
    assert not list(project.iterdir())


@pytest.mark.parametrize(
    ("transcript", "interrupted"),
    [
        ("Jarvis, es suficiente", True),
        ("Jarvis cuéntame algo más", False),
        ("es suficiente", False),
    ],
)
def test_voice_interrupt_endpoint_requires_explicit_addressed_phrase(
    tmp_path: Path,
    transcript: str,
    interrupted: bool,
) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    app.state.transcriber.transcribe = AsyncMock(return_value=(transcript, "es"))

    with TestClient(app) as client:
        response = client.post(
            "/api/voice/interrupt",
            data={"session_id": "voice"},
            files={"audio": ("interrupt.wav", b"mock", "audio/wav")},
        )

    assert response.status_code == 200
    assert response.json()["interrupted"] is interrupted
    assert list((tmp_path / ".data" / "tmp").iterdir()) == []


def test_voice_rejects_invalid_session_before_transcription(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    app.state.transcriber.transcribe = AsyncMock(return_value=("hola", "es"))

    with TestClient(app) as client:
        response = client.post(
            "/api/voice/utterance",
            data={"session_id": "bad id"},
            files={"audio": ("voice.wav", b"mock", "audio/wav")},
        )

    assert response.status_code == 400
    app.state.transcriber.transcribe.assert_not_awaited()


def test_tts_reports_unavailable_model(tmp_path: Path) -> None:
    app = create_app(fallback_settings(project_root=tmp_path))
    with TestClient(app) as client:
        response = client.post("/api/tts", json={"text": "Hola"})

    assert response.status_code == 503


def test_tts_rejects_whitespace_only_text() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client:
        response = client.post("/api/tts", json={"text": "   "})

    assert response.status_code == 422


def test_websocket_sends_initial_state() -> None:
    app = create_app(fallback_settings())
    with TestClient(app) as client, client.websocket_connect("/ws") as socket:
        snapshot = socket.receive_json()

    assert snapshot["state"] == "standby"


@pytest.mark.parametrize(
    ("filename", "expected"),
    [
        ("voice.WAV", ".wav"),
        ("voice.webm", ".webm"),
        ("../../payload.exe", ".audio"),
        (None, ".audio"),
    ],
)
def test_audio_suffix_is_allowlisted(filename: str | None, expected: str) -> None:
    assert safe_audio_suffix(filename) == expected


@pytest.mark.parametrize(
    ("session_id", "expected"),
    [("abc-123_test:v1.0", True), ("bad/id", False), ("á", False), ("", False)],
)
def test_session_id_validation(session_id: str, expected: bool) -> None:
    assert valid_session_id(session_id) is expected
