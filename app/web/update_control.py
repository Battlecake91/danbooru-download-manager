from __future__ import annotations

import hmac
import os
import re
from pathlib import Path

from fastapi import APIRouter, Header, HTTPException


TERMINAL_STATUS = re.compile(r"(?:done:[0-9a-f]{7,64}|failed:(?:checkout|pull|build|restart|health))")
ACTIVE_PHASES = {"checkout", "pull", "build", "restart", "health"}


def update_router(state_dir: Path, token: str) -> APIRouter:
    router = APIRouter(prefix="/api/web-update")
    queue = state_dir / "web-update"

    @router.get("")
    def update_status() -> dict[str, str]:
        if not token:
            return {"status": "disabled"}
        try:
            with (queue / "status").open("rb") as handle:
                status = handle.read(128).decode("ascii").strip()
        except (OSError, UnicodeError):
            return {"status": "unavailable"}
        if (queue / "request").exists():
            return {"status": status if status in ACTIVE_PHASES else "queued"}
        if TERMINAL_STATUS.fullmatch(status):
            return {"status": status}
        return {"status": "idle"}

    @router.post("", status_code=202)
    def request_update(authorization: str = Header(default="")) -> dict[str, str]:
        if not token:
            raise HTTPException(503, "Web updates are disabled")
        if not hmac.compare_digest(authorization.encode(), f"Bearer {token}".encode()):
            raise HTTPException(401, "Invalid update token")
        if update_status()["status"] == "unavailable":
            raise HTTPException(503, "The NAS update service has not initialized its queue")
        try:
            fd = os.open(queue / "request", os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
        except FileExistsError as exc:
            raise HTTPException(409, "An update is already queued or running") from exc
        except OSError as exc:
            raise HTTPException(503, "The web app cannot write to the update queue") from exc
        return {"status": "queued"}

    return router
