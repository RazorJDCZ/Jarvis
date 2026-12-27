from jarvis.services.wake import WakeGate


def test_push_to_talk_does_not_require_wake_word() -> None:
    gate = WakeGate("jarvis")

    result = gate.evaluate("a", "Cuéntame algo interesante", require_wake_word=False)

    assert result.accepted is True
    assert result.command == "Cuéntame algo interesante"


def test_wake_word_and_command_in_same_phrase() -> None:
    gate = WakeGate("jarvis")

    result = gate.evaluate("a", "Oye Jarvis, ¿quién eres?", require_wake_word=True, now=100)

    assert result.accepted is True
    assert result.activated is True
    assert result.needs_command is False
    assert result.command == "¿quién eres?"


def test_wake_word_arms_next_utterance() -> None:
    gate = WakeGate("jarvis", window_seconds=10)

    activation = gate.evaluate("a", "Jarvis", require_wake_word=True, now=100)
    command = gate.evaluate("a", "Dime la hora", require_wake_word=True, now=104)

    assert activation.needs_command is True
    assert command.accepted is True
    assert command.command == "Dime la hora"


def test_unaddressed_speech_is_ignored() -> None:
    gate = WakeGate("jarvis")

    result = gate.evaluate("a", "Esto no era para ti", require_wake_word=True, now=100)

    assert result.accepted is False


def test_armed_window_expires() -> None:
    gate = WakeGate("jarvis", window_seconds=10)
    gate.evaluate("a", "Jarvis", require_wake_word=True, now=100)

    result = gate.evaluate("a", "Dime la hora", require_wake_word=True, now=111)

    assert result.accepted is False


def test_armed_window_is_isolated_per_session() -> None:
    gate = WakeGate("jarvis", window_seconds=10)
    gate.evaluate("a", "Jarvis", require_wake_word=True, now=100)

    other_session = gate.evaluate("b", "Dime la hora", require_wake_word=True, now=101)

    assert other_session.accepted is False


def test_wake_word_is_case_and_accent_insensitive() -> None:
    gate = WakeGate("járvis")

    result = gate.evaluate("a", "OYE JARVIS: abre la calculadora", True, now=100)

    assert result.accepted is True
    assert result.command == "abre la calculadora"


def test_known_spanish_whisper_wake_variants_are_accepted() -> None:
    gate = WakeGate("jarvis")

    for transcript in (
        "Carvis, cuéntame una historia",
        "Harvis dime la hora",
        "Garvis abre la calculadora",
        "Yarvis, ¿qué ves?",
    ):
        result = gate.evaluate(transcript, transcript, True, now=100)
        assert result.accepted is True
        assert result.activated is True


def test_unrelated_near_matches_do_not_activate_jarvis() -> None:
    gate = WakeGate("jarvis")

    for transcript in ("Carlos dime la hora", "Travis abre Chrome", "avisa mañana"):
        assert gate.evaluate(transcript, transcript, True, now=100).accepted is False


def test_empty_transcript_is_ignored_in_every_mode() -> None:
    gate = WakeGate("jarvis")

    assert gate.evaluate("a", "   ", False).accepted is False
    assert gate.evaluate("a", "   ", True).accepted is False


def test_wake_sessions_are_capped_and_expired_entries_are_removed() -> None:
    gate = WakeGate("jarvis", window_seconds=10, max_sessions=2)
    gate.evaluate("a", "Jarvis", True, now=100)
    gate.evaluate("b", "Jarvis", True, now=101)
    gate.evaluate("c", "Jarvis", True, now=102)

    assert set(gate._armed_until) == {"b", "c"}

    gate.evaluate("d", "no era para ti", True, now=113)

    assert gate._armed_until == {}


def test_inline_activation_keeps_multiple_turns_open_until_idle():
    gate = WakeGate("jarvis", conversation_seconds=45)
    assert gate.evaluate("pc", "Oye Jarvis, ¿qué tengo hoy?", True, now=100).activated
    follow_up = gate.evaluate("pc", "Ve, ¿y mañana?", True, now=132)
    assert follow_up.accepted and not follow_up.activated
    assert follow_up.command == "Ve, ¿y mañana?"
    assert gate.evaluate("pc", "Ah, bacán, cuéntame más", True, now=169).accepted
    assert not gate.evaluate("pc", "Conversación de fondo", True, now=215).accepted


def test_can_rearm_at_end_of_long_playback_once():
    gate = WakeGate("jarvis", conversation_seconds=45)
    gate.evaluate("phone", "Jarvis, cuéntame una historia", True, now=10)
    token = gate.responded("phone", now=82)
    assert not gate.is_armed("phone", now=150)
    assert not gate.playback_finished("pc", token, now=150)
    assert gate.playback_finished("phone", token, now=150)
    assert not gate.playback_finished("phone", token, now=151)
    assert gate.evaluate("phone", "¿Y qué pasó después?", True, now=186).accepted


def test_close_rejects_late_playback_and_new_speech_without_wake():
    gate = WakeGate("jarvis")
    gate.evaluate("a", "Jarvis, dime la hora", True, now=100)
    token = gate.responded("a", now=102)
    assert gate.evaluate("a", "Gracias, eso es todo.", True, now=120).ended
    assert not gate.playback_finished("a", token, now=125)
    assert not gate.evaluate("a", "Dame viendo la fecha", True, now=126).accepted
    assert gate.evaluate("a", "Jarvis, dime la fecha", True, now=127).accepted


def test_wake_word_quoted_in_background_does_not_open_conversation():
    gate = WakeGate("jarvis")
    assert not gate.evaluate("pc", "Puse la app de Jarvis en la compu", True, now=54).accepted
    assert not gate.evaluate("pc", "Dijo deja de escuchar", True, now=56).ended


def test_press_to_talk_does_not_open_or_close_ambient():
    gate = WakeGate("jarvis")
    assert gate.evaluate("pc", "Jarvis, dime la hora", False, now=100).accepted
    assert not gate.is_armed("pc", now=100)
    gate.evaluate("pc", "Jarvis", True, now=105)
    assert not gate.evaluate("pc", "Deja de escuchar", False, now=106).ended
    assert gate.is_armed("pc", now=106)
