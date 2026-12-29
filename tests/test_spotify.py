from __future__ import annotations

import json
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.actions.models import ActionName, ActionStatus
from jarvis.actions.parser import DeterministicActionParser
from jarvis.config import Settings
from jarvis.main import create_app
from jarvis.services.mail_providers import challenge
from jarvis.services.spotify import Spotify

CLIENT_ID = "a" * 32
TRACK = "spotify:track:" + "a" * 22
SALSA = "spotify:playlist:" + "b" * 22
DRIVING = "spotify:playlist:" + "c" * 22
SCOPES = "user-read-playback-state user-modify-playback-state playlist-read-private"


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jarvis.services.spotify.protect", lambda data, decrypt=False: data[::-1]
    )
    return create_app(Settings(
        project_root=tmp_path, brain_mode="fallback", action_model_planning=False,
        spotify_client_id=CLIENT_ID,
    ))


def mock_api(service, monkeypatch, handler):
    monkeypatch.setattr(
        service, "client",
        lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )


def connect_fixture(service):
    service.token_path.parent.mkdir(parents=True, exist_ok=True)
    service.token_path.write_bytes(json.dumps({
        "client_id": CLIENT_ID, "access_token": "fixture-access",
        "refresh_token": "fixture-refresh",
        "expires": 4102444800, "scope": SCOPES,
    }).encode()[::-1])


def test_spotify_connect_persists_tokens_and_rejects_replay(app, monkeypatch):
    service = app.state.action_engine.catalog.spotify
    calls = []
    authorization = {}

    def handler(request):
        calls.append(request)
        assert request.url == "https://accounts.spotify.com/api/token"
        fields = parse_qs(request.content.decode())
        assert fields["client_id"] == [CLIENT_ID]
        assert fields["redirect_uri"] == authorization["redirect_uri"]
        assert fields["code"] == ["fixture-code"]
        assert challenge(fields["code_verifier"][0]) == authorization["code_challenge"][0]
        assert "client_secret" not in fields
        return httpx.Response(200, json={
            "access_token": "opaque-access", "refresh_token": "opaque-refresh",
            "expires_in": 3600, "scope": SCOPES,
        })

    mock_api(service, monkeypatch, handler)
    with TestClient(app, base_url="http://127.0.0.1:8765") as client:
        assert client.get("/api/spotify/status").json() == {
            "configured": True, "connected": False, "can_connect": True,
        }
        assert "spotifyConnection" in client.get("/organizer").text
        url = client.post("/api/spotify/connect").json()["url"]
        assert urlsplit(url).netloc == "accounts.spotify.com"
        authorization.update(parse_qs(urlsplit(url).query))
        assert authorization["code_challenge_method"] == ["S256"]
        assert authorization["redirect_uri"] == ["http://127.0.0.1:8765/api/spotify/callback"]
        assert "playlist-modify" not in authorization["scope"][0]
        path = "/api/spotify/callback"
        failure = client.get(path, params={"state": "another-state"}, follow_redirects=False)
        assert "spotify=error" in failure.headers["location"]
        assert not calls
        params = {"state": authorization["state"][0], "code": "fixture-code"}
        success = client.get(path, params=params, follow_redirects=False)
        assert success.status_code == 303 and "spotify=connected" in success.headers["location"]
        assert success.headers["cache-control"] == "no-store"
        assert client.get("/api/spotify/status").json()["connected"] is True
        assert b"opaque-refresh" not in service.token_path.read_bytes()
        fresh = Spotify(CLIENT_ID, 8765, service.token_path.parent)
        assert fresh.status()["connected"]
        assert "spotify=error" in client.get(
            path, params=params, follow_redirects=False
        ).headers["location"]
        assert len(calls) == 1
        assert client.delete("/api/spotify/connection").json()["connected"] is False
        assert not service.token_path.exists()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "text, expected, device_type, remote",
    [
        ("Reproduce salsa, porfa", {"context_uri": SALSA}, "Computer", False),
        ("Oye, Jarvis, dame poniendo salsa, porfa", {"context_uri": SALSA}, "Computer", False),
        ("Ponme una salsa", {"context_uri": SALSA}, "Computer", False),
        ("Pon un poco de salsa", {"context_uri": SALSA}, "Computer", False),
        ("Pon Vivir mi vida de Marc Anthony", {"uris": [TRACK]}, "Computer", False),
        (
            "Jarvis, me puedes poner mi playlist Para manejar en el Pixel 8",
            {"context_uri": DRIVING}, "Smartphone", True,
        ),
    ],
)
async def test_voice_commands_execute_through_action_engine(
    app, monkeypatch, text, expected, device_type, remote
):
    engine = app.state.action_engine
    service = engine.catalog.spotify
    connect_fixture(service)
    playback = []
    planner = AsyncMock()
    monkeypatch.setattr(engine.planner, "plan", planner)

    def handler(request):
        assert request.headers["authorization"] == "Bearer fixture-access"
        if request.url.path.endswith("/search"):
            assert request.url.params["type"] == "track"
            assert request.url.params["q"] == "vivir mi vida artist:marc anthony"
            return httpx.Response(200, json={"tracks": {"items": [{
                "uri": TRACK, "name": "Vivir mi vida", "artists": [{"name": "Marc Anthony"}],
            }]}})
        if request.url.path.endswith("/playlists"):
            offset = request.url.params["offset"]
            return httpx.Response(200, json={
                "items": ([{"name": "Salsa", "uri": SALSA}] if offset == "0" else [
                    {"name": "Para manejar", "uri": DRIVING},
                ]),
                "next": "https://api.spotify.com/v1/me/playlists?offset=50"
                if offset == "0" else None,
            })
        if request.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [
                {"id": "Computer", "name": "PC", "type": "Computer", "is_active": True},
                {"id": "Smartphone", "name": "Pixel 8", "type": "Smartphone"},
            ]})
        if request.url.path.endswith("/play"):
            assert request.method == "PUT"
            assert request.url.params["device_id"] == device_type
            playback.append(json.loads(request.content))
            return httpx.Response(204)
        assert request.method == "GET" and request.url.path.endswith("/player")
        return httpx.Response(200, json={
            "is_playing": True, "device": {"id": device_type},
            "item": {"uri": TRACK}, "context": {"uri": expected.get("context_uri")},
        })

    mock_api(service, monkeypatch, handler)
    result = await engine.try_handle("listener", text, remote=remote)
    assert result.name is ActionName.SPOTIFY_PLAY
    if remote:
        assert result.requires_confirmation
        assert not playback
        rejected = await engine.decide("different-session", result.action_id, True)
        assert rejected.status is ActionStatus.REJECTED and not playback
        result = await engine.decide("listener", result.action_id, True)
    assert result.status is ActionStatus.COMPLETED
    assert result.details["verified"] is True
    assert playback == [expected]
    planner.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("problem", ["no-device", "ambiguous", "unconfirmed"])
async def test_spotify_only_plays_after_unambiguous_selection(app, monkeypatch, problem):
    service = app.state.action_engine.catalog.spotify
    connect_fixture(service)
    writes = []

    def handler(request):
        if request.url.path.endswith("/search"):
            rows = [{"uri": TRACK, "name": "Salsa", "artists": [{"name": "Artista A"}]}]
            if problem == "ambiguous":
                rows.append({
                    "uri": "spotify:track:" + "d" * 22,
                    "name": "Salsa", "artists": [{"name": "Artista B"}],
                })
            return httpx.Response(200, json={"tracks": {"items": rows}})
        if request.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [
                {"id": "pc", "name": "PC", "is_restricted": problem == "no-device"},
            ]})
        if request.method == "PUT":
            writes.append(request)
            return httpx.Response(204)
        return httpx.Response(204)

    mock_api(service, monkeypatch, handler)
    result = await service.play("Salsa", "track")
    if problem == "unconfirmed":
        assert result.success and not result.details["verified"] and len(writes) == 1
        assert "Le pedí a Spotify" in result.message
    else:
        assert not result.success and not writes
        assert ("Abre Spotify" if problem == "no-device" else "varias opciones") in result.message


@pytest.mark.asyncio
async def test_spotify_refreshes_on_401_and_falls_back_to_public_genre_playlist(app, monkeypatch):
    service = app.state.action_engine.catalog.spotify
    connect_fixture(service)
    refreshes = []

    def handler(request):
        if request.url.host == "accounts.spotify.com":
            assert parse_qs(request.content.decode())["refresh_token"] == ["fixture-refresh"]
            refreshes.append(request)
            return httpx.Response(200, json={"access_token": "new-token", "expires_in": 3600})
        if request.headers["authorization"] == "Bearer fixture-access":
            return httpx.Response(401)
        assert request.headers["authorization"] == "Bearer new-token"
        if request.url.path.endswith("/playlists"):
            return httpx.Response(200, json={"items": []})
        if request.url.path.endswith("/search"):
            assert request.url.params["type"] == "playlist"
            return httpx.Response(200, json={
                "playlists": {"items": [None, {"name": "Salsa clásica", "uri": SALSA}]},
            })
        if request.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [{"id": "pc", "name": "PC"}]})
        if request.method == "PUT":
            assert json.loads(request.content) == {"context_uri": SALSA}
        return httpx.Response(204)

    mock_api(service, monkeypatch, handler)
    result = await service.play("salsa", "genre")
    assert result.success and len(refreshes) == 1
    assert service._tokens()["refresh_token"] == "fixture-refresh"


@pytest.mark.asyncio
async def test_spotify_verifies_playback_when_device_state_lags(app, monkeypatch):
    service = app.state.action_engine.catalog.spotify
    connect_fixture(service)
    states = 0

    def handler(request):
        nonlocal states
        if request.url.path.endswith("/search"):
            return httpx.Response(
                200, json={"tracks": {"items": [{"uri": TRACK, "name": "Vivir Mi Vida"}]}},
            )
        if request.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [{"id": "pc", "name": "PC"}]})
        if request.method == "PUT":
            return httpx.Response(200, text="OK")
        states += 1
        return httpx.Response(200, json={
            "device": {"id": "pc"}, "item": {"uri": TRACK}, "is_playing": states > 1,
        })

    mock_api(service, monkeypatch, handler)
    result = await service.play("vivir mi vida", "track")
    assert result.success and result.details["verified"] and states == 2


@pytest.mark.asyncio
async def test_artist_voice_request_uses_verified_spotify_credit_without_codex(app, monkeypatch):
    engine = app.state.action_engine
    service = engine.catalog.spotify
    connect_fixture(service)
    planner = AsyncMock()
    monkeypatch.setattr(engine.planner, "plan", planner)
    plays = []

    def handler(request):
        if request.url.path.endswith("/search"):
            if request.url.params["type"] == "artist":
                assert request.url.params["q"] == "juan liz guerra"
                return httpx.Response(200, json={"artists": {"items": [
                    {"name": "Juan Luis Guerra 4.40", "uri": "spotify:artist:" + "b" * 22},
                    {"name": "Juan Luis Guerra", "uri": "spotify:artist:" + "c" * 22},
                    {"name": "Juanes", "uri": "spotify:artist:" + "d" * 22},
                ]}})
            assert request.url.params["q"] == 'artist:"Juan Luis Guerra 4.40"'
            return httpx.Response(200, json={"tracks": {"items": [
                {"uri": TRACK, "name": "Otro tema", "artists": [{"name": "Otro artista"}]},
                {"uri": TRACK, "name": "La Travesía", "artists": [{"name": "Juan Luis Guerra"}]},
            ]}})
        if request.url.path.endswith("/devices"):
            return httpx.Response(200, json={"devices": [{"id": "pc", "name": "PC"}]})
        if request.method == "PUT":
            plays.append(json.loads(request.content))
            return httpx.Response(204)
        return httpx.Response(200, json={
            "device": {"id": "pc"}, "item": {"uri": TRACK}, "is_playing": True,
        })

    mock_api(service, monkeypatch, handler)
    for text in (
        "Oye Jarvis, ponga una canción de Juan Liz Guerra",
        "Pong una canción de Juan Liz Guerra en Spotify, por favor.",
    ):
        result = await engine.try_handle("voice", text)
        assert result.status is ActionStatus.COMPLETED
        assert "La Travesía" in result.message
    assert plays == [{"uris": [TRACK]}] * 2
    planner.assert_not_awaited()


def test_music_command_preserves_workflow_and_respects_other_services():
    parser = DeterministicActionParser()
    plan = parser.parse("Reproduzca una canción de Juan Luis Guerra y baja el volumen")
    assert [step.name for step in plan.steps] == [ActionName.SPOTIFY_PLAY, ActionName.VOLUME_CHANGE]
    assert plan.steps[0].arguments["kind"] == "artist"
    assert parser.parse("Pon una canción de Juan Luis Guerra en YouTube") is None
    assert parser.parse("No pongas una canción de Juan Luis Guerra") is None
