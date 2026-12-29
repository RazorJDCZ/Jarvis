from __future__ import annotations

import asyncio
import importlib.util
import io
import re
import sys
import wave
from array import array
from typing import Any

from jarvis.config import Settings
from jarvis.providers.elevenlabs import ElevenLabsTTS
from jarvis.schemas import ProviderStatus
from jarvis.services.preferences import PreferenceStore
from jarvis.text import strip_emojis


def prepare_speech_text(text: str) -> str:
    """Remove visual-only markup and soften punctuation that causes theatrical pauses."""

    clean = strip_emojis(text)
    clean = re.sub(r"```(?:[\w.+-]+)?\s*|```", " ", clean)
    clean = re.sub(r"(?m)^\s{0,3}(?:[-*•]|\d+[.)])\s+", "", clean)
    clean = re.sub(r"[*_`#]+", "", clean)
    clean = re.sub(r"\.{2,}|…+", ", ", clean)
    clean = re.sub(r"\s*[;:—–]\s*", ", ", clean)
    clean = re.sub(r"[!?]{2,}", lambda match: match.group(0)[0], clean)
    clean = re.sub(r"[ \t]*\n+[ \t]*", ". ", clean)
    clean = re.sub(r"\s+", " ", clean)
    clean = re.sub(r"\s+([,.!?])", r"\1", clean)
    clean = re.sub(r",\s*,+", ", ", clean)
    clean = re.sub(r",\s*\.", ".", clean)
    clean = re.sub(r"\.\s*,", ".", clean)
    return clean.strip(" ,")


def compress_speech_pauses(
    audio: bytes, max_pause_seconds: float = 0.08, *, low_energy: bool = False
) -> bytes:
    """Shorten long near-silent runs without changing pitch or spoken samples."""

    try:
        with wave.open(io.BytesIO(audio), "rb") as source:
            params = source.getparams()
            if params.sampwidth != 2 or params.comptype != "NONE" or params.nchannels < 1:
                return audio
            frames = source.readframes(params.nframes)
    except (EOFError, ValueError, wave.Error):
        return audio
    samples = array("h")
    samples.frombytes(frames)
    if sys.byteorder != "little":
        samples.byteswap()
    channels = params.nchannels
    frame_count = len(samples) // channels
    if not frame_count:
        return audio
    peak = max(abs(sample) for sample in samples)
    # Kokoro leaves a faint low-energy tail around punctuation. Treating that tail as
    # silence makes the audible pause match the configured cap without clipping speech.
    threshold = max(120, min(650, int(peak * 0.018)))
    maximum = max(1, int(params.framerate * max_pause_seconds))
    exact_limit = min(maximum, int(params.framerate * 0.08)) if low_energy else maximum
    ranges = []
    start = None
    for frame in range(frame_count):
        offset = frame * channels
        silent = all(abs(samples[offset + channel]) <= threshold for channel in range(channels))
        if silent and start is None:
            start = frame
        elif not silent and start is not None:
            ranges.append((start, frame, exact_limit))
            start = None
    if start is not None:
        ranges.append((start, frame_count, exact_limit))
    if low_energy and peak > 1000:
        # Local voices sometimes leave a soft tail spread across an otherwise silent pause.
        # Only inspect long stretches of quiet 10 ms frames to preserve natural short pauses.
        hop = max(1, params.framerate // 100)
        rms_limit = max(90, min(220, int(peak * 0.009)))
        start = None
        for frame in range(0, frame_count, hop):
            end = min(frame + hop, frame_count)
            segment = samples[frame * channels : end * channels]
            quiet = sum(value * value for value in segment) <= len(segment) * rms_limit**2
            if quiet and start is None:
                start = frame
            elif not quiet and start is not None:
                if frame - start > maximum:
                    ranges.append((start, frame, maximum))
                start = None
        if start is not None and frame_count - start > maximum:
            ranges.append((start, frame_count, maximum))

    cuts: list[tuple[int, int]] = []
    for start, end, keep in ranges:
        if end - start > keep:
            cuts.append((start + keep // 2, end - (keep - keep // 2)))
    if not cuts:
        return audio
    output = array("h")
    cursor = 0
    for start, end in sorted(cuts):
        if start > cursor:
            output.extend(samples[cursor * channels : start * channels])
        cursor = max(cursor, end)
    output.extend(samples[cursor * channels :])
    if sys.byteorder != "little":
        output.byteswap()
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as target:
        target.setparams(params)
        target.writeframes(output.tobytes())
    return buffer.getvalue()


class PiperTTS:
    """Local neural speech with Kokoro first and Piper as a reliable fallback.

    The historical class name is kept so existing API and scripts remain compatible.
    """

    def __init__(self, settings: Settings) -> None:
        self.usage = None
        self.settings = settings
        self._elevenlabs = ElevenLabsTTS(settings.elevenlabs_api_key, settings.elevenlabs_voice_id)
        self._kokoro: Any | None = None
        self._kokoro_failed = False
        self._voice: Any | None = None
        self._load_lock = asyncio.Lock()
        self._synthesis_lock = asyncio.Lock()

    def track_usage(self, usage):
        self.usage = self._elevenlabs.usage = usage
        return self._elevenlabs.subscription_quota if self._elevenlabs.configured else None

    def _kokoro_ready(self) -> bool:
        return not self._kokoro_failed and (
            self._kokoro is not None
            or (
                importlib.util.find_spec("kokoro_onnx") is not None
                and importlib.util.find_spec("soundfile") is not None
                and self.settings.kokoro_model.is_file()
                and self.settings.kokoro_voices.is_file()
            )
        )

    def _piper_ready(self) -> bool:
        return self._voice is not None or (
            importlib.util.find_spec("piper") is not None and self.settings.piper_model.is_file()
        )

    async def status(self) -> ProviderStatus:
        if self._elevenlabs.available:
            return ProviderStatus(
                available=True,
                name="ElevenLabs / v4 Turbo",
                detail="Voz en línea configurada con respaldo local",
            )
        if self._kokoro_ready():
            return ProviderStatus(
                available=True,
                name=f"Kokoro 82M / {self.settings.kokoro_voice}",
                detail="Voz masculina grave Onyx; síntesis neural local con Piper como respaldo",
            )
        if self._piper_ready():
            return ProviderStatus(
                available=True,
                name="Piper / es_ES-sharvard",
                detail="Voz neural local lista; falta Kokoro y se usa el respaldo Piper",
            )
        return ProviderStatus(
            available=False,
            name="Voz de Windows",
            detail="Faltan los modelos de voz locales; se usará la voz instalada en Windows",
        )

    async def _ensure_kokoro(self) -> Any:
        if self._kokoro is not None:
            return self._kokoro
        async with self._load_lock:
            if self._kokoro is None:
                from kokoro_onnx import Kokoro

                def load():
                    import onnxruntime as ort

                    options = ort.SessionOptions()
                    options.intra_op_num_threads = 3
                    options.inter_op_num_threads = 1
                    session = ort.InferenceSession(
                        str(self.settings.kokoro_model),
                        sess_options=options,
                        providers=["CPUExecutionProvider"],
                    )
                    return Kokoro.from_session(session, str(self.settings.kokoro_voices))

                self._kokoro = await asyncio.to_thread(load)
        return self._kokoro

    async def _ensure_piper(self) -> Any:
        if self._voice is not None:
            return self._voice
        async with self._load_lock:
            if self._voice is None:
                from piper import PiperVoice

                self._voice = await asyncio.to_thread(
                    PiperVoice.load,
                    str(self.settings.piper_model),
                )
        return self._voice

    async def _synthesize_kokoro(self, text: str) -> bytes:
        engine = await self._ensure_kokoro()

        def _run() -> bytes:
            import soundfile as sf

            available_voices = set(engine.voices)
            preference_store = PreferenceStore(self.settings.data_dir / "preferences.json")
            preferences = preference_store.get()
            voice = (
                preferences.voice if preference_store.path.exists() else self.settings.kokoro_voice
            )
            if voice not in available_voices:
                configured = self.settings.kokoro_voice
                if configured in available_voices:
                    voice = configured
                elif "am_onyx" in available_voices:
                    voice = "am_onyx"
                elif "em_santa" in available_voices:
                    voice = "em_santa"
                else:
                    voice = "em_alex"
            samples, sample_rate = engine.create(
                text,
                voice=voice,
                speed=preferences.voice_speed
                if preference_store.path.exists()
                else self.settings.kokoro_speed,
                lang="es",
            )
            buffer = io.BytesIO()
            sf.write(buffer, samples, sample_rate, format="WAV", subtype="PCM_16")
            return buffer.getvalue()

        return await asyncio.to_thread(_run)

    async def _synthesize_piper(self, text: str) -> bytes:
        voice = await self._ensure_piper()

        def _run() -> bytes:
            from piper.config import SynthesisConfig

            synthesis_config = SynthesisConfig(
                speaker_id=max(0, self.settings.piper_speaker_id),
                length_scale=max(0.75, min(self.settings.piper_length_scale, 1.5)),
                noise_scale=max(0.0, min(self.settings.piper_noise_scale, 1.5)),
                noise_w_scale=max(0.0, min(self.settings.piper_noise_w_scale, 1.5)),
                normalize_audio=True,
                volume=max(0.1, min(self.settings.piper_volume, 1.5)),
            )
            buffer = io.BytesIO()
            with wave.open(buffer, "wb") as wav_file:
                voice.synthesize_wav(text, wav_file, syn_config=synthesis_config)
            return buffer.getvalue()

        return await asyncio.to_thread(_run)

    async def _synthesize(self, text: str) -> bytes:
        async with self._synthesis_lock:
            if self._kokoro_ready():
                try:
                    return await self._synthesize_kokoro(text)
                except Exception as exc:
                    self._kokoro_failed = True
                    if not self._piper_ready():
                        raise RuntimeError(
                            "La voz Kokoro local no pudo sintetizar el audio"
                        ) from exc
            if self._piper_ready():
                try:
                    return await self._synthesize_piper(text)
                except Exception as exc:
                    raise RuntimeError(
                        "La voz Piper de respaldo no pudo sintetizar el audio"
                    ) from exc
            status = await self.status()
            raise RuntimeError(status.detail)

    async def synthesize(self, text: str, *, local_only: bool = False) -> bytes:
        clean_text = prepare_speech_text(text)
        if not clean_text:
            raise RuntimeError("No hay texto pronunciable")
        if not local_only:
            cloud_audio = await self._elevenlabs.synthesize(clean_text)
            if cloud_audio is not None:
                return cloud_audio
        task = asyncio.create_task(self._synthesize(clean_text))
        try:
            audio = await asyncio.shield(task)
            if not local_only and self.usage is not None:
                self.usage.add("voice_local", generations=1, characters=len(clean_text))
            return await asyncio.to_thread(compress_speech_pauses, audio, 0.5, low_energy=True)
        except asyncio.CancelledError:
            await task
            raise
