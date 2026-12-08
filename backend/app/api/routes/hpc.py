from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.services.hpc.access import (
    HPCAccessError,
    connect_hpc_access,
    disconnect_hpc_access,
    get_hpc_access_status,
    get_hpc_key_status,
    hpc_profile_mutation_lock,
)
from app.services.hpc.profiles import HPCProfileError, get_selected_profile
from app.services.hpc.ssh import HPCConnectionError, run_ssh
from app.services.hpc.provisioning import (
    HPCProvisioningError,
    get_hpc_worker_status,
    initialize_hpc_environment,
)

router = APIRouter()


class ConnectPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    passphrase: SecretStr | None = None
    profile_id: str | None = Field(default=None, min_length=1, max_length=36)


@router.get("/access")
def hpc_access_status(db: Session = Depends(get_db)):
    try:
        return get_hpc_access_status(db)
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/access/key-status")
def hpc_access_key_status():
    try:
        return get_hpc_key_status()
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.post("/access/connect")
def hpc_access_connect(
    response: Response,
    payload: ConnectPayload | None = None,
    db: Session = Depends(get_db),
):
    # Sensitive request/response data must not be cached. Uvicorn access logs do
    # not log request bodies; do not add body logging for this endpoint.
    response.headers["Cache-Control"] = "no-store"
    response.headers["Pragma"] = "no-cache"
    passphrase = (
        payload.passphrase.get_secret_value()
        if payload is not None and payload.passphrase is not None
        else None
    )
    try:
        if passphrase is not None and len(passphrase) > 1024:
            raise HTTPException(status_code=422, detail="The SSH passphrase is too long.")
        profile_id = payload.profile_id if payload else None
        return connect_hpc_access(db, passphrase=passphrase, profile_id=profile_id)
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    finally:
        # Best-effort reference release. Python strings cannot be guaranteed to
        # be zeroed; the service copies the value into a mutable byte buffer.
        passphrase = None
        payload = None


@router.post("/access/disconnect")
def hpc_access_disconnect(db: Session = Depends(get_db)):
    try:
        # Keep the lease active for the duration of a provisioning SSH command.
        with hpc_profile_mutation_lock():
            return disconnect_hpc_access(db)
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/status")
def hpc_status():
    try:
        profile = get_selected_profile()
        output = run_ssh("echo SPI_HPC_OK && hostname")
        parts = output.split("\n", 1)
        if not parts or parts[0] != "SPI_HPC_OK":
            raise HPCConnectionError("Unexpected response from HPC.")
        remote_hostname = parts[1].strip() if len(parts) > 1 else None
        return {"connected": True, "hostname": remote_hostname, "remote_root": profile.remote_root}
    except (HPCConnectionError, HPCProfileError) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/initialize")
def initialize_hpc():
    try:
        # Keep the selected profile and access lease stable while files are deployed.
        with hpc_profile_mutation_lock():
            profile = get_selected_profile()
            return initialize_hpc_environment(profile)
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    except HPCProfileError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except HPCProvisioningError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


@router.get("/worker")
def hpc_worker_check():
    try:
        profile = get_selected_profile()
        return get_hpc_worker_status(profile)
    except HPCProfileError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except HPCProvisioningError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
