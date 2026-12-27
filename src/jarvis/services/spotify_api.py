from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse

from jarvis.services.spotify import Spotify, SpotifyError


def spotify_router(service: Spotify, require_local):
    router = APIRouter(prefix="/api/spotify")

    @router.get("/status")
    async def status(request: Request):
        local = not getattr(request.state, "is_remote", False)
        try:
            return {**service.status(), "can_connect": local}
        except SpotifyError as exc:
            raise HTTPException(503, str(exc)) from None

    @router.post("/connect")
    async def connect(request: Request):
        require_local(request)
        try:
            return {"url": service.authorization_url()}
        except SpotifyError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.get("/callback")
    async def callback(request: Request, state: str = "", code: str = ""):
        require_local(request)
        headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
        try:
            await service.authorize(state, code)
        except SpotifyError:
            return RedirectResponse("/organizer?spotify=error#connections", 303, headers)
        return RedirectResponse("/organizer?spotify=connected#connections", 303, headers)

    @router.delete("/connection")
    async def disconnect(request: Request):
        require_local(request)
        try:
            await service.disconnect()
        except OSError:
            raise HTTPException(503, "No pude limpiar la conexión guardada de Spotify.") from None
        return {"connected": False}

    return router
