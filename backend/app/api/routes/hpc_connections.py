from __future__ import annotations

from contextlib import contextmanager
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.hpc_access import HPCAccessLease
from app.models.hpc_connection import HPCConnectionProfile, HPCConnectionSelection
from app.schemas.hpc_connection import HPCConnectionProfileWrite
from app.services.hpc.access import HPCAccessError, hpc_profile_mutation_lock
from app.services.hpc.profiles import (
    HPCProfileError,
    get_profile_by_id,
    profile_to_response,
    selected_profile_id,
    validate_profile_files,
    profile_to_config,
)

router = APIRouter()


@contextmanager
def _profile_mutation_guard():
    try:
        with hpc_profile_mutation_lock():
            yield
    except HPCAccessError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc


def _lease_is_active(db: Session) -> bool:
    record = db.get(HPCAccessLease, 1)
    if record is None or record.state != "connected":
        return False
    from datetime import datetime, timezone
    expires = record.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)
    return expires > datetime.now(timezone.utc)


def _selected_state(db: Session) -> HPCConnectionSelection:
    state = db.get(HPCConnectionSelection, 1)
    if state is None:
        state = HPCConnectionSelection(id=1, profile_id=None)
        db.add(state)
        db.flush()
    return state


def _validate_payload_files(payload: HPCConnectionProfileWrite) -> None:
    # Validate paths stay within the configured mount and point to existing files.
    from app.services.hpc.profiles import HPCProfileConfig
    candidate = HPCProfileConfig(
        id="validation",
        name=payload.name,
        host=payload.host,
        port=payload.port,
        username=payload.username,
        remote_root=payload.remote_root,
        private_key_file=payload.private_key_file,
        public_key_file=payload.public_key_file,
        known_hosts_file=payload.known_hosts_file,
        lease_minutes=payload.lease_minutes,
    )
    validate_profile_files(candidate)


def _payload_values(payload: HPCConnectionProfileWrite) -> dict:
    return {
        "name": payload.name,
        "host": payload.host,
        "port": payload.port,
        "username": payload.username,
        "remote_root": payload.remote_root,
        "private_key_file": payload.private_key_file,
        "public_key_file": payload.public_key_file,
        "known_hosts_file": payload.known_hosts_file,
        "lease_minutes": payload.lease_minutes,
    }


@router.get("")
def list_hpc_connections(db: Session = Depends(get_db)):
    profiles = db.scalars(select(HPCConnectionProfile).order_by(HPCConnectionProfile.created_at, HPCConnectionProfile.name)).all()
    selected_id = selected_profile_id(db)
    from app.core.config import settings
    return {
        "profiles": [profile_to_response(profile, selected_id) for profile in profiles],
        "selectedProfileId": selected_id,
        "maxLeaseMinutes": settings.hpc_access_lease_minutes,
        "sshDirectoryLabel": "/run/spi-ssh (mounted read-only from the host)",
    }


@router.post("", status_code=201)
def create_hpc_connection(payload: HPCConnectionProfileWrite, db: Session = Depends(get_db)):
    with _profile_mutation_guard():
        try:
            _validate_payload_files(payload)
        except HPCProfileError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        from app.core.config import settings
        if payload.lease_minutes > settings.hpc_access_lease_minutes:
            raise HTTPException(
                status_code=422,
                detail=f"Profile lease cannot exceed the configured maximum of {settings.hpc_access_lease_minutes} minutes.",
            )
        profile = HPCConnectionProfile(id=str(uuid4()), **_payload_values(payload))
        db.add(profile)
        state = _selected_state(db)
        if state.profile_id is None:
            state.profile_id = profile.id
        db.commit()
        db.refresh(profile)
        return profile_to_response(profile, selected_profile_id(db))


@router.put("/{profile_id}")
def update_hpc_connection(profile_id: str, payload: HPCConnectionProfileWrite, db: Session = Depends(get_db)):
    with _profile_mutation_guard():
        profile = get_profile_by_id(profile_id, db)
        if _lease_is_active(db):
            raise HTTPException(status_code=409, detail="Disconnect from HPC before editing a connection profile.")
        try:
            _validate_payload_files(payload)
        except HPCProfileError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        from app.core.config import settings
        if payload.lease_minutes > settings.hpc_access_lease_minutes:
            raise HTTPException(
                status_code=422,
                detail=f"Profile lease cannot exceed the configured maximum of {settings.hpc_access_lease_minutes} minutes.",
            )
        for key, value in _payload_values(payload).items():
            setattr(profile, key, value)
        db.commit()
        db.refresh(profile)
        return profile_to_response(profile, selected_profile_id(db))


@router.post("/{profile_id}/select")
def select_hpc_connection(profile_id: str, db: Session = Depends(get_db)):
    with _profile_mutation_guard():
        profile = get_profile_by_id(profile_id, db)
        if _lease_is_active(db):
            raise HTTPException(status_code=409, detail="Disconnect from HPC before selecting a different profile.")
        try:
            validate_profile_files(profile_to_config(profile))
        except HPCProfileError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        state = _selected_state(db)
        state.profile_id = profile.id
        db.commit()
        return {"selectedProfileId": profile.id, "profile": profile_to_response(profile, profile.id)}


@router.delete("/{profile_id}", status_code=204)
def delete_hpc_connection(profile_id: str, response: Response, db: Session = Depends(get_db)):
    with _profile_mutation_guard():
        profile = get_profile_by_id(profile_id, db)
        if _lease_is_active(db):
            raise HTTPException(status_code=409, detail="Disconnect from HPC before deleting a connection profile.")
        state = _selected_state(db)
        was_selected = state.profile_id == profile.id
        db.delete(profile)
        db.flush()
        if was_selected:
            next_profile = db.scalar(
                select(HPCConnectionProfile).order_by(HPCConnectionProfile.created_at, HPCConnectionProfile.name).limit(1)
            )
            state.profile_id = next_profile.id if next_profile else None
        db.commit()
        response.status_code = 204
        return response
