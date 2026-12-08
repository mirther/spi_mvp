from __future__ import annotations

import ntpath
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import SessionLocal
from app.models.hpc_connection import HPCConnectionProfile, HPCConnectionSelection


class HPCProfileError(RuntimeError):
    pass


@dataclass(frozen=True)
class HPCProfileConfig:
    id: str
    name: str
    host: str
    port: int
    username: str
    remote_root: str
    private_key_file: str
    public_key_file: str
    known_hosts_file: str
    lease_minutes: int

    @property
    def root(self) -> PurePosixPath:
        return PurePosixPath(self.remote_root)

    @property
    def data_dir(self) -> PurePosixPath:
        return self.root / "storage" / "data"

    @property
    def projects_dir(self) -> PurePosixPath:
        return self.root / "projects"

    @property
    def tmp_dir(self) -> PurePosixPath:
        return self.root / "tmp"

    @property
    def python_path(self) -> PurePosixPath:
        return self.root / ".venv" / "bin" / "python"

    @property
    def worker_runner(self) -> PurePosixPath:
        return self.root / "workers" / "runner.py"


def profile_to_config(profile: HPCConnectionProfile) -> HPCProfileConfig:
    return HPCProfileConfig(
        id=profile.id,
        name=profile.name,
        host=profile.host,
        port=profile.port,
        username=profile.username,
        remote_root=profile.remote_root,
        private_key_file=profile.private_key_file,
        public_key_file=profile.public_key_file,
        known_hosts_file=profile.known_hosts_file,
        lease_minutes=profile.lease_minutes,
    )


def get_profile_by_id(profile_id: str, db: Session) -> HPCConnectionProfile:
    profile = db.get(HPCConnectionProfile, profile_id)
    if profile is None:
        raise HPCProfileError("The selected HPC connection profile does not exist.")
    return profile


def get_selected_profile(db: Session | None = None) -> HPCProfileConfig:
    owns_session = db is None
    session = db or SessionLocal()
    try:
        selection = session.get(HPCConnectionSelection, 1)
        if selection is None or not selection.profile_id:
            raise HPCProfileError("No HPC connection is selected. Open HPC Connections and select a profile.")
        profile = session.get(HPCConnectionProfile, selection.profile_id)
        if profile is None:
            raise HPCProfileError("The selected HPC connection profile no longer exists.")
        return profile_to_config(profile)
    finally:
        if owns_session:
            session.close()


def resolve_profile_file(profile: HPCProfileConfig, field_name: str) -> Path:
    filename = getattr(profile, field_name)
    root = settings.hpc_ssh_key_directory.expanduser().resolve()
    relative = PurePosixPath(filename)
    if relative.is_absolute() or ".." in relative.parts:
        raise HPCProfileError("SSH file paths must stay inside the configured SSH directory.")
    candidate = (root / Path(*relative.parts)).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise HPCProfileError("SSH file path resolves outside the configured SSH directory.") from exc
    return candidate


def validate_profile_files(profile: HPCProfileConfig) -> tuple[Path, Path, Path]:
    private_key = resolve_profile_file(profile, "private_key_file")
    public_key = resolve_profile_file(profile, "public_key_file")
    known_hosts = resolve_profile_file(profile, "known_hosts_file")
    for label, path in (
        ("private key", private_key),
        ("public key", public_key),
        ("known hosts", known_hosts),
    ):
        if not path.is_file():
            raise HPCProfileError(f"Configured {label} file was not found in the mounted SSH directory: {path.name}")
    if private_key.suffix.lower() == ".ppk":
        raise HPCProfileError("PuTTY .ppk keys are not supported. Export an OpenSSH-format private key first.")
    return private_key, public_key, known_hosts


def profile_to_response(profile: HPCConnectionProfile, selected_id: str | None) -> dict:
    config = profile_to_config(profile)
    files_ok = True
    try:
        validate_profile_files(config)
    except (HPCProfileError, OSError):
        files_ok = False
    return {
        "id": profile.id,
        "name": profile.name,
        "host": profile.host,
        "port": profile.port,
        "username": profile.username,
        "remoteRoot": profile.remote_root,
        "privateKeyFile": profile.private_key_file,
        "publicKeyFile": profile.public_key_file,
        "knownHostsFile": profile.known_hosts_file,
        "leaseMinutes": profile.lease_minutes,
        "selected": profile.id == selected_id,
        "filesAvailable": files_ok,
    }


def _legacy_filename(value: Path | None, fallback: str) -> str:
    if value is None:
        return fallback
    raw = str(value).strip()
    if not raw:
        return fallback
    # Legacy .env paths may have been written on Windows but are read in Linux.
    return ntpath.basename(raw.replace("/", "\\")) or fallback


def seed_legacy_default_profile(db: Session) -> None:
    """Import the old .env HPC settings once without touching existing user data."""
    first_profile = db.scalar(select(HPCConnectionProfile).order_by(HPCConnectionProfile.created_at).limit(1))
    selection = db.get(HPCConnectionSelection, 1)

    if first_profile is None and settings.hpc_host and settings.hpc_user:
        profile = HPCConnectionProfile(
            id=str(uuid4()),
            name="Default HPC",
            host=settings.hpc_host,
            port=settings.hpc_port,
            username=settings.hpc_user,
            remote_root=settings.hpc_root,
            private_key_file=_legacy_filename(settings.hpc_ssh_private_key_path, "spi_hpc"),
            public_key_file=_legacy_filename(settings.hpc_ssh_public_key_path, "spi_hpc.pub"),
            known_hosts_file=_legacy_filename(settings.hpc_ssh_known_hosts_path, "known_hosts"),
            lease_minutes=settings.hpc_access_lease_minutes,
        )
        db.add(profile)
        db.flush()
        if selection is None:
            selection = HPCConnectionSelection(id=1, profile_id=profile.id)
            db.add(selection)
        elif selection.profile_id is None:
            selection.profile_id = profile.id
    elif selection is None:
        db.add(HPCConnectionSelection(id=1, profile_id=first_profile.id if first_profile else None))
    elif selection.profile_id is None and first_profile is not None:
        selection.profile_id = first_profile.id
    db.commit()


def selected_profile_id(db: Session) -> str | None:
    selection = db.get(HPCConnectionSelection, 1)
    return selection.profile_id if selection else None
