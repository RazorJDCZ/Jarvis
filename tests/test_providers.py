from __future__ import annotations

import io
import json
import wave
from pathlib import Path
from unittest.mock import AsyncMock

import httpx
import numpy as np
import pytest

from jarvis.config import Settings
from jarvis.providers.brain import AutoBrain, CodexBrain, FallbackBrain, OllamaBrain, build_brain
from jarvis.providers.stt import WhisperTranscriber
from jarvis.providers.tts import PiperTTS, compress_speech_pauses, prepare_speech_text
from jarvis.schemas import ProviderStatus
from jarvis.services.preferences import Preferences


def mock_httpx(
    monkeypatch: pytest.MonkeyPatch,
    handler,
) -> None:
    original_client = httpx.AsyncClient
    transport = httpx.MockTransport(handler)

    def client_factory(**kwargs):
        return original_client(transport=transport, **kwargs)

    monkeypatch.setattr("jarvis.providers.brain.httpx.AsyncClient", client_factory)


@pytest.mark.asyncio
async def test_ollama_status_finds_configured_model(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"models": [{"name": "embeddinggemma"}]})

    mock_httpx(monkeypatch, handler)
    status = await OllamaBrain(Settings()).status()

    assert status.available is True
    assert "embeddinggemma" in status.name


@pytest.mark.asyncio
async def test_ollama_status_handles_malformed_payload(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"models": [None, {"wrong": 1}]})

    mock_httpx(monkeypatch, handler)
    status = await OllamaBrain(Settings()).status()

    assert status.available is False
    assert "falta descargar" in status.detail


@pytest.mark.asyncio
async def test_ollama_status_handles_connection_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("offline", request=request)

    mock_httpx(monkeypatch, handler)
    status = await OllamaBrain(Settings()).status()

    assert status.available is False
    assert "no detectado" in status.detail


@pytest.mark.asyncio
async def test_ollama_chat_sends_non_streaming_request(monkeypatch: pytest.MonkeyPatch) -> None:
    received: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        received.append(json.loads(request.content))
        return httpx.Response(200, json={"message": {"content": "  Todo listo.  "}})

    mock_httpx(monkeypatch, handler)
    answer = await OllamaBrain(Settings(adaptive_resources=False)).chat(
        [{"role": "user", "content": "hola"}]
    )

    assert answer == "Todo listo."
    assert len(received) == 1
    assert received[0]["stream"] is False
    assert received[0]["think"] is False
    assert received[0]["keep_alive"] == "0s"
    assert received[0]["options"]["temperature"] == pytest.approx(0.45)
    assert received[0]["options"]["num_predict"] == 512


@pytest.mark.asyncio
async def test_ollama_deep_chat_uses_a_larger_controlled_answer_budget(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    received: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        received.append(json.loads(request.content))
        return httpx.Response(
            200,
            json={
                "message": {
                    "thinking": "razonamiento privado",
                    "content": "Conclusión analítica.",
                }
            },
        )

    mock_httpx(monkeypatch, handler)
    answer = await OllamaBrain(Settings()).chat_deep([{"role": "user", "content": "analiza esto"}])

    assert answer == "Conclusión analítica."
    assert received[0]["think"] is False
    assert received[0]["options"]["temperature"] == pytest.approx(0.35)
    assert received[0]["options"]["num_predict"] == 1_024


@pytest.mark.asyncio
async def test_ollama_warmup_is_idempotent(monkeypatch: pytest.MonkeyPatch) -> None:
    requests: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request.url.path)
        return httpx.Response(200, json={"response": "LISTO"})

    mock_httpx(monkeypatch, handler)
    brain = OllamaBrain(
        Settings(
            ollama_warmup_enabled=True,
            ollama_warmup_min_free_gb=0,
            ollama_keep_alive="30m",
        )
    )

    assert await brain.warmup() is True
    assert await brain.warmup() is True
    assert requests == ["/api/generate"]


@pytest.mark.asyncio
async def test_ollama_warmup_skips_when_memory_is_low(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("No debe contactar Ollama con memoria insuficiente")

    mock_httpx(monkeypatch, handler)
    brain = OllamaBrain(Settings(ollama_warmup_enabled=True, ollama_warmup_min_free_gb=6))
    monkeypatch.setattr(brain, "_available_memory_gb", lambda: 1.5)

    assert await brain.warmup() is False


@pytest.mark.asyncio
async def test_ollama_release_only_unloads_a_resident_model(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    requests: list[tuple[str, str, dict[str, object] | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content) if request.content else None
        requests.append((request.method, request.url.path, payload))
        if request.url.path == "/api/ps":
            return httpx.Response(200, json={"models": [{"name": "embeddinggemma"}]})
        return httpx.Response(200, json={"done": True})

    mock_httpx(monkeypatch, handler)
    brain = OllamaBrain(Settings())

    assert await brain.release() is True
    assert requests == [
        ("GET", "/api/ps", None),
        ("POST", "/api/generate", {"model": "embeddinggemma", "keep_alive": 0}),
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "payload",
    [{}, {"message": None}, {"message": {"content": "  "}}],
)
async def test_ollama_chat_rejects_empty_responses(
    monkeypatch: pytest.MonkeyPatch,
    payload: dict[str, object],
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload)

    mock_httpx(monkeypatch, handler)

    with pytest.raises(RuntimeError, match="respuesta vacia"):
        await OllamaBrain(Settings()).chat([{"role": "user", "content": "hola"}])


@pytest.mark.asyncio
async def test_fallback_brain_has_useful_offline_responses() -> None:
    brain = FallbackBrain()

    greeting = await brain.chat([{"role": "user", "content": "Hola"}])
    identity = await brain.chat([{"role": "user", "content": "¿Quién eres?"}])
    generic = await brain.chat([{"role": "user", "content": "Prueba"}])

    assert "Juan Diego" in greeting
    assert "asistente personal" in identity
    assert "Prueba" in generic


def test_brain_factory_respects_mode() -> None:
    assert isinstance(build_brain(Settings(brain_mode="fallback")), FallbackBrain)
    assert isinstance(build_brain(Settings(brain_mode="codex")), CodexBrain)
    assert isinstance(build_brain(Settings(brain_mode="auto")), AutoBrain)
    with pytest.raises(ValueError, match="auto, codex o fallback"):
        Settings(brain_mode="ollama")


class FakeCodexClient:
    def __init__(self) -> None:
        self.calls: list[dict[str, object]] = []
        self.started = False
        self.closed = False

    async def account_summary(self) -> dict[str, str | bool | None]:
        return {
            "available": True,
            "plan_type": "plus",
            "model": "gpt-5.6-luna",
            "detail": "ok",
        }

    async def start(self) -> None:
        self.started = True

    async def generate_text(self, **kwargs) -> str:
        self.calls.append(kwargs)
        return "Respuesta comprobada."

    async def close(self) -> None:
        self.closed = True


@pytest.mark.asyncio
async def test_codex_brain_uses_account_models_without_exposing_tools() -> None:
    client = FakeCodexClient()
    brain = CodexBrain(
        Settings(
            brain_mode="codex",
            codex_model="gpt-5.6-luna",
            codex_deep_model="gpt-5.6-luna",
            codex_effort="high",
            codex_deep_effort="high",
        ),
        client,  # type: ignore[arg-type]
    )
    messages = [
        {"role": "system", "content": "Responde con claridad."},
        {"role": "user", "content": "Hola"},
    ]

    status = await brain.status()
    normal = await brain.chat(messages)
    deep = await brain.chat_deep(messages)
    await brain.close()

    assert status.available is True
    assert "gpt-5.6-luna" in status.name
    assert normal == deep == "Respuesta comprobada."
    assert client.calls[0]["model"] == "gpt-5.6-luna"
    assert client.calls[0]["effort"] == "high"
    assert client.calls[1]["model"] == "gpt-5.6-luna"
    assert client.calls[1]["effort"] == "high"
    assert "tools" not in client.calls[0]
    assert client.closed is True


@pytest.mark.asyncio
async def test_voice_provider_statuses_without_models(tmp_path: Path) -> None:
    settings = Settings(project_root=tmp_path, stt_model="missing")

    stt = await WhisperTranscriber(settings).status()
    tts = await PiperTTS(settings).status()

    assert stt.available is True
    assert "primera frase" in stt.detail
    assert tts.available is False
    assert "Windows" in tts.detail


@pytest.mark.asyncio
async def test_kokoro_is_preferred_and_generates_pcm_wav(tmp_path: Path) -> None:
    settings = Settings(
        project_root=tmp_path,
        kokoro_voice="em_alex",
        kokoro_speed=0.96,
    )
    provider = PiperTTS(settings)

    class FakeKokoro:
        voices = ("em_alex", "em_santa")
        invocation = None

        def create(self, text, voice, speed, lang):
            self.invocation = (text, voice, speed, lang)
            return np.zeros(2_400, dtype=np.float32), 24_000

    fake_kokoro = FakeKokoro()
    provider._kokoro = fake_kokoro

    status = await provider.status()
    audio = await provider.synthesize("Hola, Juandi.")

    assert status.available is True
    assert "Kokoro" in status.name
    assert audio.startswith(b"RIFF")
    assert fake_kokoro.invocation == ("Hola, Juandi.", "em_alex", 0.96, "es")


@pytest.mark.asyncio
async def test_deep_male_onyx_is_the_default_voice(tmp_path: Path) -> None:
    settings = Settings(project_root=tmp_path, kokoro_voice="am_onyx", kokoro_speed=1.28)
    provider = PiperTTS(settings)

    class FakeKokoro:
        voices = ("am_onyx", "em_alex", "em_santa")
        invocation = None

        def create(self, text, voice, speed, lang):
            self.invocation = (text, voice, speed, lang)
            return np.zeros(2_400, dtype=np.float32), 24_000

    fake_kokoro = FakeKokoro()
    provider._kokoro = fake_kokoro

    audio = await provider.synthesize("Buenas noches, Juan Diego.")

    assert Preferences().voice == "am_onyx"
    assert Preferences().voice_speed == pytest.approx(1.28)
    assert audio.startswith(b"RIFF")
    assert fake_kokoro.invocation == (
        "Buenas noches, Juan Diego.",
        "am_onyx",
        1.28,
        "es",
    )


def test_speech_text_removes_visual_markup_and_reduces_heavy_punctuation() -> None:
    assert prepare_speech_text("**Estado:**\n- Listo... ✅") == "Estado, Listo"


def test_tts_compresses_long_silence_without_changing_spoken_samples() -> None:
    sample_rate = 24_000
    spoken = np.full(sample_rate // 10, 4_000, dtype=np.int16)
    silence = np.zeros(sample_rate // 2, dtype=np.int16)
    samples = np.concatenate((spoken, silence, spoken))
    source = io.BytesIO()
    with wave.open(source, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(samples.tobytes())

    compressed = compress_speech_pauses(source.getvalue())

    with wave.open(io.BytesIO(compressed), "rb") as wav_file:
        result = np.frombuffer(wav_file.readframes(wav_file.getnframes()), dtype=np.int16)
        assert wav_file.getframerate() == sample_rate
    assert len(result) == len(spoken) * 2 + int(sample_rate * 0.08)
    assert np.array_equal(result[: len(spoken)], spoken)
    assert np.array_equal(result[-len(spoken) :], spoken)


@pytest.mark.asyncio
async def test_voice_caps_long_low_energy_pause_and_keeps_short_pause(tmp_path: Path) -> None:
    sample_rate = 24_000
    spoken = np.full(sample_rate // 10, 12_000, dtype=np.int16)
    short_pause = np.zeros(sample_rate // 20, dtype=np.int16)
    long_pause = np.zeros(sample_rate, dtype=np.int16)
    long_pause[::120] = 280  # A faint tail prevents a continuous zero-silence run.
    audio = io.BytesIO()
    with wave.open(audio, "wb") as writer:
        writer.setparams((1, 2, sample_rate, 0, "NONE", "not compressed"))
        writer.writeframes(
            np.concatenate((spoken, short_pause, spoken, long_pause, spoken)).tobytes()
        )
    provider = PiperTTS(Settings(project_root=tmp_path))
    provider._synthesize = AsyncMock(return_value=audio.getvalue())

    result = await provider.synthesize("Ya quedó. Tiene 3.14. Lo revisó el Dr. Pérez.")

    with wave.open(io.BytesIO(result), "rb") as reader:
        frames = np.frombuffer(reader.readframes(reader.getnframes()), dtype=np.int16)
    assert len(frames) == len(spoken) * 3 + len(short_pause) + sample_rate // 2
    assert np.array_equal(frames[len(spoken) : len(spoken) + len(short_pause)], short_pause)
    assert np.array_equal(frames[-len(spoken) :], spoken)
    provider._synthesize.assert_awaited_once_with("Ya quedó. Tiene 3.14. Lo revisó el Dr. Pérez.")


@pytest.mark.asyncio
async def test_elevenlabs_shares_repeated_audio_and_skips_local_warmup(tmp_path, monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    provider = PiperTTS(Settings(
        project_root=tmp_path, elevenlabs_api_key="fixture", elevenlabs_voice_id="a" * 20,
    ))
    request = AsyncMock(return_value=b"cloud")
    local = AsyncMock(return_value=b"local")
    monkeypatch.setattr(provider._elevenlabs, "_request", request)
    monkeypatch.setattr(provider, "_synthesize", local)

    assert await provider.synthesize("Listo.", local_only=True) == b"local"
    request.assert_not_awaited()
    assert await asyncio.gather(
        provider.synthesize("Listo. ✅"), provider.synthesize("Listo."),
    ) == [b"cloud", b"cloud"]
    request.assert_awaited_once_with("Listo.")


@pytest.mark.asyncio
async def test_elevenlabs_errors_cool_down_and_keep_local_voice(tmp_path, monkeypatch):
    from unittest.mock import AsyncMock

    import httpx

    provider = PiperTTS(Settings(
        project_root=tmp_path, elevenlabs_api_key="fixture", elevenlabs_voice_id="a" * 20,
    ))
    request = AsyncMock(side_effect=httpx.ReadTimeout("fixture"))
    monkeypatch.setattr(provider._elevenlabs, "_request", request)
    monkeypatch.setattr(provider, "_synthesize", AsyncMock(return_value=b"local"))

    assert await provider.synthesize("Uno.") == b"local"
    assert await provider.synthesize("Dos.") == b"local"
    assert request.await_count == 1


@pytest.mark.asyncio
async def test_tts_removes_emojis_before_synthesis(tmp_path: Path) -> None:
    provider = PiperTTS(Settings(project_root=tmp_path))

    class FakeKokoro:
        voices = ("am_onyx",)
        text = ""

        def create(self, text, voice, speed, lang):
            del voice, speed, lang
            self.text = text
            return np.zeros(2_400, dtype=np.float32), 24_000

    fake_kokoro = FakeKokoro()
    provider._kokoro = fake_kokoro

    await provider.synthesize("Listo 😏. Operación completa ✅")

    assert fake_kokoro.text == "Listo. Operación completa"


@pytest.mark.asyncio
async def test_kokoro_failure_disables_it_and_falls_back_to_piper(tmp_path: Path) -> None:
    provider = PiperTTS(Settings(project_root=tmp_path))

    class BrokenKokoro:
        voices = ("em_alex",)

        @staticmethod
        def create(*_args, **_kwargs):
            raise ValueError("broken model")

    class FakePiper:
        @staticmethod
        def synthesize_wav(_text, wav_file, syn_config=None) -> None:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22_050)
            wav_file.writeframes(b"\x00\x00" * 10)

    provider._kokoro = BrokenKokoro()
    provider._voice = FakePiper()

    audio = await provider.synthesize("Hola.")
    status = await provider.status()

    assert audio.startswith(b"RIFF")
    assert provider._kokoro_failed is True
    assert "Piper" in status.name


@pytest.mark.asyncio
async def test_piper_uses_gentle_configured_voice_parameters(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = Settings(
        project_root=tmp_path,
        piper_speaker_id=0,
        piper_length_scale=1.06,
        piper_noise_scale=0.60,
        piper_noise_w_scale=0.70,
        piper_volume=0.96,
    )
    provider = PiperTTS(settings)

    class FakeVoice:
        config = None

        def synthesize_wav(self, _text, wav_file, syn_config=None) -> None:
            self.config = syn_config
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(22_050)
            wav_file.writeframes(b"\x00\x00" * 10)

    fake_voice = FakeVoice()
    provider._voice = fake_voice

    async def available() -> ProviderStatus:
        return ProviderStatus(available=True, name="Piper", detail="ok")

    monkeypatch.setattr(provider, "status", available)

    audio = await provider.synthesize("Hola, Juandi.")

    assert audio.startswith(b"RIFF")
    assert fake_voice.config.speaker_id == 0
    assert fake_voice.config.length_scale == pytest.approx(1.06)
    assert fake_voice.config.noise_scale == pytest.approx(0.60)
    assert fake_voice.config.noise_w_scale == pytest.approx(0.70)
    assert fake_voice.config.volume == pytest.approx(0.96)
