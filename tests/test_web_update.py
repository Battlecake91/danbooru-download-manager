import pytest
from fastapi import HTTPException

from app.web.update_control import update_router


def test_update_request_requires_token_and_prevents_duplicates(tmp_path):
    router = update_router(tmp_path, "test-secret")
    handlers = {method: route.endpoint for route in router.routes for method in route.methods}
    request_update = handlers["POST"]
    update_status = handlers["GET"]
    auth = "Bearer test-secret"

    with pytest.raises(HTTPException) as denied:
        request_update("")
    assert denied.value.status_code == 401
    with pytest.raises(HTTPException) as unavailable:
        request_update(auth)
    assert unavailable.value.status_code == 503

    queue = tmp_path / "web-update"
    queue.mkdir()
    status = queue / "status"
    status.write_text("idle\n")
    assert request_update(auth) == {"status": "queued"}
    assert update_status() == {"status": "queued"}
    with pytest.raises(HTTPException) as duplicate:
        request_update(auth)
    assert duplicate.value.status_code == 409

    status.write_text("build\n")
    assert update_status() == {"status": "build"}
    status.write_text("done:1234abc\n")
    (queue / "request").unlink()
    assert update_status() == {"status": "done:1234abc"}
