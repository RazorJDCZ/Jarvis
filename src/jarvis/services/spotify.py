from __future__ import annotations

import asyncio
import json
import re
import secrets
import time
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path
from urllib.parse import urlencode

import httpx

from jarvis.actions.models import ExecutionResult
from jarvis.services.mail_providers import challenge
from jarvis.services.mail_store import protect

_ACCOUNTS = "https://accounts.spotify.com"
_API = "https://api.spotify.com/v1"
_SCOPES = "user-read-playback-state user-modify-playback-state playlist-read-private"
_NO_DEVICE = "Abre Spotify en el dispositivo donde quieres escuchar y vuelve a pedírmelo."


class SpotifyError(RuntimeError):
    pass


def _name(value: str) -> str:
    text = unicodedata.normalize("NFKD", value.casefold())
    return " ".join(re.findall(r"[^\W_]+", "".join(
        char for char in text if not unicodedata.combining(char)
    )))


@dataclass(frozen=True, slots=True)
class _Item:
    uri: str
    title: str
    kind: str
    credit: str


class Spotify:
    def __init__(self, client_id: str, port: int, data_dir: Path):
        self.usage = None
        self.client_id = client_id if re.fullmatch(r"[a-fA-F0-9]{32}", client_id) else ""
        self.redirect = f"http://127.0.0.1:{port}/api/spotify/callback"
        self.token_path = data_dir / "spotify.dpapi"
        self._pending: tuple[str, str, float] | None = None
        self._lock = asyncio.Lock()

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=6, trust_env=False, follow_redirects=False,
            event_hooks=self.usage.http_hooks("spotify") if self.usage else None,
        )

    def _tokens(self):
        if not self.token_path.exists():
            return {}
        try:
            tokens = json.loads(protect(self.token_path.read_bytes(), True))
            return tokens if tokens.get("client_id") == self.client_id else {}
        except (OSError, ValueError, RuntimeError, AttributeError):
            raise SpotifyError("No pude abrir la conexión guardada de Spotify.") from None

    def status(self):
        return {
            "configured": bool(self.client_id),
            "connected": bool(self.client_id and self._tokens()),
        }

    def authorization_url(self) -> str:
        if not self.client_id:
            raise SpotifyError("Falta configurar el Client ID de Spotify en Jarvis.")
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        self._pending = (state, verifier, time.monotonic() + 600)
        return _ACCOUNTS + "/authorize?" + urlencode({
            "response_type": "code", "client_id": self.client_id, "scope": _SCOPES,
            "redirect_uri": self.redirect, "state": state,
            "code_challenge_method": "S256", "code_challenge": challenge(verifier),
        })

    async def authorize(self, state: str, code: str) -> None:
        async with self._lock:
            pending = self._pending
            if (
                not pending or pending[2] <= time.monotonic() or not state.isascii()
                or not secrets.compare_digest(pending[0], state)
            ):
                raise SpotifyError("La autorización venció. Pulsa Conectar Spotify otra vez.")
            self._pending = None
            if not code:
                raise SpotifyError("Spotify no concedió el acceso.")
            async with self.client() as client:
                await self._exchange(client, {
                    "grant_type": "authorization_code", "code": code,
                    "code_verifier": pending[1], "redirect_uri": self.redirect,
                })

    async def disconnect(self) -> None:
        async with self._lock:
            self._pending = None
            self.token_path.unlink(missing_ok=True)

    async def _exchange(self, client, fields, previous=None):
        try:
            response = await client.post(_ACCOUNTS + "/api/token", data={
                "client_id": self.client_id, **fields,
            })
            data = response.json()
            if not response.is_success:
                if data.get("error") == "invalid_grant" and previous:
                    self.token_path.unlink(missing_ok=True)
                    raise SpotifyError(
                        "La conexión de Spotify venció. Vuelve a conectarla en Mi día."
                    )
                raise SpotifyError("Spotify rechazó la autorización. Revisa la conexión en Mi día.")
            access = data["access_token"]
            refresh = data.get("refresh_token") or (previous or {}).get("refresh_token")
            scopes = data.get("scope", (previous or {}).get("scope", ""))
            lifetime = int(data["expires_in"])
            if not isinstance(access, str) or not access or not refresh or lifetime <= 0:
                raise ValueError
            if not set(_SCOPES.split()).issubset(scopes.split()):
                raise SpotifyError("Spotify necesita permisos para reproducir y leer playlists.")
            tokens = {
                "client_id": self.client_id, "access_token": access, "refresh_token": refresh,
                "scope": scopes, "expires": time.time() + lifetime,
            }
            encrypted = protect(json.dumps(tokens).encode())
            self.token_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.token_path.with_suffix(".tmp")
            try:
                temporary.write_bytes(encrypted)
                temporary.replace(self.token_path)
            finally:
                temporary.unlink(missing_ok=True)
            return tokens
        except SpotifyError:
            raise
        except (
            httpx.HTTPError, OSError, ValueError, RuntimeError, KeyError, TypeError, AttributeError
        ):
            raise SpotifyError("No pude completar la conexión con Spotify.") from None

    async def _request(self, client, method, path, **kwargs):
        tokens = self._tokens()
        if not tokens:
            raise SpotifyError("Conecta Spotify en Mi día → Conexiones desde tu computadora.")

        async def refresh():
            return await self._exchange(client, {
                "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"],
            }, tokens)

        if tokens["expires"] <= time.time() + 30:
            tokens = await refresh()
        for attempt in range(2):
            try:
                response = await client.request(method, _API + path, headers={
                    "Authorization": "Bearer " + tokens["access_token"],
                }, **kwargs)
            except httpx.RequestError:
                if method == "PUT":
                    raise SpotifyError(
                        "Spotify no confirmó la orden. Revisa si la música empezó."
                    ) from None
                raise SpotifyError("Spotify no respondió. Inténtalo otra vez.") from None
            if response.status_code != 401 or attempt:
                break
            tokens = await refresh()
        if response.status_code == 401:
            raise SpotifyError("Spotify rechazó la sesión. Vuelve a conectarlo en Mi día.")
        if response.status_code == 403:
            raise SpotifyError(
                "Spotify no permitió la orden. Revisa tu cuenta Premium y el dispositivo."
            )
        if response.status_code == 404 and path.startswith("/me/player"):
            raise SpotifyError(_NO_DEVICE)
        if response.status_code == 429:
            raise SpotifyError("Spotify limitó las consultas. Inténtalo en un momento.")
        if not response.is_success:
            raise SpotifyError("Spotify rechazó la solicitud. Inténtalo en un momento.")
        if method == "PUT" or not response.content:
            return {}
        try:
            payload = response.json()
            if isinstance(payload, dict):
                return payload
        except ValueError:
            pass
        raise SpotifyError("Spotify devolvió una respuesta que Jarvis no pudo verificar.")

    @staticmethod
    def _items(rows, kind):
        entries = []
        for row in rows:
            if not isinstance(row, dict) or row.get("is_playable") is False:
                continue
            uri, title = row.get("uri", ""), row.get("name", "")
            if not isinstance(uri, str) or not isinstance(title, str) or not title or not (
                re.fullmatch(rf"spotify:{kind}:[A-Za-z0-9]{{22}}", uri)
            ):
                continue
            if kind == "track":
                credit = ", ".join(artist.get("name", "") for artist in row.get("artists", []))
            else:
                owner = row.get("owner") or {}
                credit = owner.get("display_name") or owner.get("id") or ""
            entries.append(_Item(uri, title, kind, credit))
        return entries

    async def _search(self, client, query, kind):
        data = await self._request(client, "GET", "/search", params={
            "q": query, "type": kind, "limit": 10,
        })
        return self._items(data.get(kind + "s", {}).get("items", []), kind)

    @staticmethod
    def _artist_name(value):
        # Spotify can list the same credit with and without a numeric band suffix.
        return _name(re.sub(r"\s+\d+\.\d+$", "", value))

    async def _resolve_artist(self, client, query):
        artists = await self._search(client, query, "artist")
        needle = _name(query)
        ranked = {}
        for artist in artists:
            if _name(artist.title) == needle:
                return artist.title
            ranked.setdefault(self._artist_name(artist.title), artist.title)
        scores = sorted(
            ((SequenceMatcher(None, needle, name).ratio(), artist)
             for name, artist in ranked.items()),
            key=lambda item: item[0], reverse=True,
        )
        if scores and scores[0][0] >= 0.82:
            if len(scores) == 1 or scores[0][0] - scores[1][0] >= 0.06:
                return scores[0][1]
            choices = " o ".join(f"«{artist}»" for _, artist in scores[:2])
            raise SpotifyError(f"Encontré dos artistas parecidos: {choices}. ¿Cuál buscas?")
        raise SpotifyError(f"No encontré al artista «{query}» en Spotify.")

    async def _artist_track(self, client, query):
        artist = await self._resolve_artist(client, query)
        tracks = await self._search(client, f'artist:"{artist}"', "track")
        for track in tracks:
            if self._artist_name(artist) in {
                self._artist_name(credit.strip()) for credit in track.credit.split(",")
            }:
                return track
        raise SpotifyError(f"No encontré canciones disponibles de «{artist}» en Spotify.")

    async def _my_playlists(self, client):
        playlists = []
        for offset in range(0, 1000, 50):
            data = await self._request(client, "GET", "/me/playlists", params={
                "limit": 50, "offset": offset,
            })
            playlists.extend(self._items(data.get("items", []), "playlist"))
            if not data.get("next"):
                break
        return playlists

    @staticmethod
    def _matches(items, title, artist=""):
        needle = _name(title)
        artist_name = _name(artist)
        candidates = [
            item for item in items
            if not artist_name
            or artist_name in {_name(credit) for credit in item.credit.split(",")}
        ]
        exact = [item for item in candidates if _name(item.title) == needle]
        return exact or [item for item in candidates if needle in _name(item.title)]

    async def _target(self, client, query, kind, artist):
        if kind == "artist":
            return await self._artist_track(client, query)
        if kind in {"playlist", "genre"}:
            matches = self._matches(await self._my_playlists(client), query, artist)
            if not matches:
                public = await self._search(client, query, "playlist")
                matches = self._matches(public, query, artist)
        else:
            phrase = f"{query} artist:{artist}" if artist else query
            matches = self._matches(await self._search(client, phrase, "track"), query, artist)
            if not matches and kind == "auto" and not artist:
                matches = self._matches(await self._my_playlists(client), query)
                if not matches:
                    matches = self._matches(await self._search(client, query, "playlist"), query)
        if not matches:
            raise SpotifyError(f"No encontré «{query}» en Spotify.")
        distinct = {}
        for item in matches:
            distinct.setdefault((_name(item.title), _name(item.credit)), item)
        unique = list(distinct.values())
        if kind != "genre" and len(unique) > 1:
            choices = ", ".join(
                f"«{item.title}»{f' de {item.credit}' if item.credit else ''}"
                for item in unique[:3]
            )
            hint = "Incluye «de la cuenta» y el nombre del dueño." if kind == "playlist" else (
                "Vuelve a pedírmela con el nombre y el artista."
            )
            raise SpotifyError(f"Encontré varias opciones en Spotify: {choices}. {hint}")
        return matches[0]

    async def _device(self, client, requested):
        data = await self._request(client, "GET", "/me/player/devices")
        devices = [
            device for device in data.get("devices", [])
            if device.get("id") and device.get("name") and not device.get("is_restricted")
        ]
        if not devices:
            raise SpotifyError(_NO_DEVICE)
        if requested:
            key = _name(requested)
            kinds = {"pc": "computer", "computadora": "computer", "celular": "smartphone"}
            choices = [device for device in devices if key == _name(device["name"])]
            if not choices:
                choices = [
                    device for device in devices
                    if key in _name(device["name"])
                    or kinds.get(key) == str(device.get("type", "")).casefold()
                ]
        else:
            choices = [device for device in devices if device.get("is_active")] or devices
        if len(choices) != 1:
            names = ", ".join(device["name"] for device in (choices or devices)[:5])
            raise SpotifyError(f"Dispositivos disponibles en Spotify: {names}. Indica cuál usar.")
        return choices[0]

    async def play(self, query, kind, artist="", device="") -> ExecutionResult:
        try:
            async with self._lock, self.client() as client:
                if not self.client_id:
                    raise SpotifyError("Spotify todavía no está configurado en Jarvis.")
                target = await self._target(client, query, kind, artist)
                player = await self._device(client, device)
                body = {"uris": [target.uri]} if target.kind == "track" else {
                    "context_uri": target.uri,
                }
                await self._request(client, "PUT", "/me/player/play", json=body, params={
                    "device_id": player["id"],
                })
                verified = False
                try:
                    for delay in (0, .35, .65):
                        if delay:
                            await asyncio.sleep(delay)
                        state = await self._request(client, "GET", "/me/player")
                        evidence = state.get("item" if target.kind == "track" else "context")
                        if (
                            state.get("is_playing") and (evidence or {}).get("uri") == target.uri
                            and (state.get("device") or {}).get("id") == player["id"]
                        ):
                            verified = True
                            break
                except SpotifyError:
                    pass
            wording = "Suena" if verified else "Le pedí a Spotify que reproduzca"
            title = f"«{target.title}»"
            if target.kind == "track" and target.credit:
                title += f" de {target.credit}"
            return ExecutionResult(True, f"{wording} {title} en {player['name']}.", {
                "verified": verified, "device": player["name"], "title": target.title,
            })
        except SpotifyError as exc:
            return ExecutionResult(False, str(exc))
