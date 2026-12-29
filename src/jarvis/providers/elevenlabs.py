from __future__ import annotations

import asyncio
import hashlib
import io
import re
import time
import wave
from collections import OrderedDict

import httpx

_SAMPLE_RATE = 24_000
_MAX_AUDIO = 8 * 1024 * 1024
_MODEL = "eleven_v4_turbo"


class ElevenLabsTTS:
    def __init__(self, api_key: str, voice_id: str) -> None:
        self.usage = None
        self._api_key = api_key
        self._voice_id = voice_id
        self.configured = bool(api_key and re.fullmatch(r"[A-Za-z0-9]{20}", voice_id))
        self._cooldown_until = 0.0
        self._lock = asyncio.Lock()
        self._cache: OrderedDict[bytes, bytes] = OrderedDict()
        self._cache_size = 0

    @property
    def available(self) -> bool:
        return self.configured and time.monotonic() >= self._cooldown_until

    async def synthesize(self, text: str) -> bytes | None:
        if not self.configured or not text:
            return None
        key = hashlib.sha256(text.encode()).digest()
        async with self._lock:
            cached = self._cache.get(key)
            if cached is not None:
                if self.usage is not None:
                    self.usage.add("elevenlabs", cached=1)
                self._cache.move_to_end(key)
                return cached
            if not self.available:
                return None
            try:
                async with asyncio.timeout(10):
                    audio = await self._request(text)
            except (httpx.RequestError, TimeoutError, ValueError):
                self._cooldown_until = time.monotonic() + 60
                return None
            if audio is not None and len(audio) <= _MAX_AUDIO:
                while self._cache and (
                    len(self._cache) >= 64 or self._cache_size + len(audio) > _MAX_AUDIO
                ):
                    self._cache_size -= len(self._cache.popitem(last=False)[1])
                self._cache[key] = audio
                self._cache_size += len(audio)
            return audio

    async def subscription_quota(self) -> dict[str, int | None]:
        # This endpoint returns billing details. Only the numeric quota leaves this method.
        async with httpx.AsyncClient(timeout=4, trust_env=False) as client:
            response = await client.get(
                "https://api.elevenlabs.io/v1/user/subscription",
                headers={"xi-api-key": self._api_key},
            )
            if response.status_code in {401, 403}:
                return {"permission_required": True}
            response.raise_for_status()
            payload = response.json()
        if not isinstance(payload, dict):
            return {}
        used, limit = payload.get("character_count"), payload.get("character_limit")
        if type(used) is not int or type(limit) is not int or used < 0 or limit <= 0:
            return {}
        reset = payload.get("next_character_count_reset_unix")
        return {
            "used": used,
            "limit": limit,
            "remaining": max(0, limit - used),
            "resets_at": reset if type(reset) is int and 0 < reset < 4_102_444_800 else None,
        }

    async def _request(self, text: str) -> bytes | None:
        if self.usage is not None:
            self.usage.add("elevenlabs", requests=1, characters=len(text))
        async with httpx.AsyncClient(timeout=8, trust_env=False) as client, client.stream(
            "POST",
            f"https://api.elevenlabs.io/v1/text-to-speech/{self._voice_id}",
            headers={"xi-api-key": self._api_key},
            params={"output_format": "pcm_24000"},
            json={
                "text": text,
                "model_id": _MODEL,
                "language_code": "es",
                "voice_settings": {"speed": 1.08},
            },
        ) as response:
            if self.usage is not None and response.status_code == 429:
                self.usage.add("elevenlabs", limited=1)
            if not response.is_success:
                client_errors = {400, 401, 402, 403, 404, 422, 429}
                delay = 600 if response.status_code in client_errors else 60
                self._cooldown_until = time.monotonic() + delay
                return None
            content_type = response.headers.get("Content-Type", "")
            if not content_type.startswith(("audio/", "application/octet-stream")):
                raise ValueError("ElevenLabs did not return audio")
            frames = bytearray()
            async for chunk in response.aiter_bytes():
                frames.extend(chunk)
                if len(frames) > _MAX_AUDIO:
                    raise ValueError("ElevenLabs audio exceeds the response limit")
        if not frames or len(frames) % 2:
            raise ValueError("ElevenLabs returned incomplete PCM audio")
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as target:
            target.setnchannels(1)
            target.setsampwidth(2)
            target.setframerate(_SAMPLE_RATE)
            target.writeframes(frames)
        return buffer.getvalue()
