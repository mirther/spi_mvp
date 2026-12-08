from __future__ import annotations

import os
import re
import select
import socket
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import SessionLocal
from app.models.hpc_access import HPCAccessLease
from app.services.hpc.openssh import find_openssh_executable
from app.services.hpc.profiles import (
    HPCProfileConfig,
    HPCProfileError,
    get_selected_profile,
    validate_profile_files,
)

_FINGERPRINT_RE = re.compile(r"SHA256:[A-Za-z0-9+/]+={0,2}")
_ASKPASS_MAGIC = b"SPI-SSH-ASKPASS-V1\n"
_ATTEMPT_LOCK = threading.Lock()
_FAILED_ATTEMPTS: list[float] = []
_CONNECT_LOCK = threading.Lock()
_MAX_FAILED_ATTEMPTS = 5
_FAILED_ATTEMPT_WINDOW = 300


class HPCAccessError(RuntimeError):
    def __init__(self, message: str, status_code: int = 409):
        super().__init__(message)
        self.status_code = status_code


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _normalise_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _find_executable(name: str) -> str:
    try:
        return find_openssh_executable(name)
    except FileNotFoundError as exc:
        raise HPCAccessError(str(exc), 503) from exc


def _run_local(args: list[str], timeout: int = 10, env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            args,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
            stdin=subprocess.DEVNULL,
            env=env,
        )
    except subprocess.TimeoutExpired as exc:
        raise HPCAccessError(f"{Path(args[0]).name} timed out.", 503) from exc
    except OSError as exc:
        raise HPCAccessError(f"Could not run {Path(args[0]).name}: {exc}", 503) from exc


def _public_key_fingerprint(profile: HPCProfileConfig) -> str:
    try:
        _, public_key, _ = validate_profile_files(profile)
    except HPCProfileError as exc:
        raise HPCAccessError(str(exc), 503) from exc
    result = _run_local([_find_executable("ssh-keygen"), "-lf", str(public_key)])
    if result.returncode != 0:
        raise HPCAccessError("Could not read the configured SSH public key. Check the profile's public-key file.", 503)
    match = _FINGERPRINT_RE.search(result.stdout)
    if not match:
        raise HPCAccessError("Could not determine the configured SSH public-key fingerprint.", 503)
    return match.group(0)


def _agent_fingerprints() -> set[str]:
    agent_socket = str(settings.hpc_agent_socket)
    if not Path(agent_socket).exists():
        raise HPCAccessError("The SPI SSH agent is not running. Restart the SPI Docker services.", 503)
    env = os.environ.copy()
    env["SSH_AUTH_SOCK"] = agent_socket
    result = _run_local([_find_executable("ssh-add"), "-l"], env=env)
    output = f"{result.stdout}\n{result.stderr}"
    if result.returncode == 0:
        return set(_FINGERPRINT_RE.findall(output))
    if "agent has no identities" in output.lower() or "no identities" in output.lower():
        return set()
    if "could not open a connection" in output.lower() or "error connecting to agent" in output.lower():
        raise HPCAccessError("SPI could not contact its internal SSH agent. Restart the backend container.", 503)
    if result.returncode == 1 and not output.strip():
        return set()
    raise HPCAccessError("Could not read identities from the SPI SSH agent.", 503)


def _identity_is_loaded(fingerprint: str) -> bool:
    return fingerprint in _agent_fingerprints()


def get_hpc_key_status() -> dict:
    profile = _active_profile()
    fingerprint = _public_key_fingerprint(profile)
    return {"loaded": _identity_is_loaded(fingerprint)}


def _active_profile() -> HPCProfileConfig:
    try:
        return get_selected_profile()
    except HPCProfileError as exc:
        raise HPCAccessError(str(exc), 409) from exc


def _record_failed_attempt() -> None:
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _FAILED_ATTEMPTS[:] = [item for item in _FAILED_ATTEMPTS if now - item < _FAILED_ATTEMPT_WINDOW]
        _FAILED_ATTEMPTS.append(now)
        if len(_FAILED_ATTEMPTS) > _MAX_FAILED_ATTEMPTS:
            _FAILED_ATTEMPTS[:] = _FAILED_ATTEMPTS[-_MAX_FAILED_ATTEMPTS:]


def _check_attempt_limit() -> None:
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _FAILED_ATTEMPTS[:] = [item for item in _FAILED_ATTEMPTS if now - item < _FAILED_ATTEMPT_WINDOW]
        if len(_FAILED_ATTEMPTS) >= _MAX_FAILED_ATTEMPTS:
            raise HPCAccessError("Too many unsuccessful SSH key attempts. Wait five minutes before trying again.", 429)


def _clear_failed_attempts() -> None:
    with _ATTEMPT_LOCK:
        _FAILED_ATTEMPTS.clear()


def _serve_askpass_once(socket_path: Path, secret: bytearray, stop: threading.Event, ready: threading.Event) -> None:
    listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    try:
        listener.bind(str(socket_path))
        os.chmod(socket_path, 0o600)
        listener.listen(1)
        listener.setblocking(False)
        ready.set()
        responses = 0
        while not stop.is_set() and responses < 3:
            readable, _, _ = select.select([listener], [], [], 0.1)
            if not readable:
                continue
            connection, _ = listener.accept()
            with connection:
                connection.settimeout(2)
                request = bytearray()
                while len(request) <= 128 and not request.endswith(b"\n"):
                    part = connection.recv(128)
                    if not part:
                        break
                    request.extend(part)
                if bytes(request) == _ASKPASS_MAGIC:
                    connection.sendall(bytes(secret) + b"\n")
                    responses += 1
    except OSError:
        ready.set()
        return
    finally:
        listener.close()


def _load_identity_with_passphrase(profile: HPCProfileConfig, passphrase: str, lifetime_seconds: int) -> str:
    if os.name == "nt":
        raise HPCAccessError("Browser-based SSH passphrase loading is supported by the Docker deployment. Start SPI with Docker Compose.", 501)
    if "\n" in passphrase or "\r" in passphrase or "\x00" in passphrase:
        raise HPCAccessError("The passphrase contains unsupported control characters.", 422)
    try:
        private_key, public_key, _ = validate_profile_files(profile)
    except HPCProfileError as exc:
        raise HPCAccessError(str(exc), 503) from exc

    agent_socket = settings.hpc_agent_socket
    if not agent_socket.exists():
        raise HPCAccessError("The SPI SSH agent is not running. Restart the backend container.", 503)

    runtime_root = settings.hpc_runtime_directory
    runtime_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    request_dir = Path(tempfile.mkdtemp(prefix="askpass-", dir=runtime_root))
    os.chmod(request_dir, 0o700)
    temporary_key = request_dir / "identity"
    askpass_socket = request_dir / "prompt.sock"
    secret = bytearray(passphrase.encode("utf-8"))
    stop_server = threading.Event()
    server_ready = threading.Event()
    server_thread = threading.Thread(
        target=_serve_askpass_once,
        args=(askpass_socket, secret, stop_server, server_ready),
        name="spi-ssh-askpass-once",
        daemon=True,
    )

    try:
        # Docker Desktop/Windows bind mounts may not expose POSIX 0600 permissions.
        # Copy the still-encrypted key into the private tmpfs runtime directory.
        file_descriptor = os.open(temporary_key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(file_descriptor, "wb") as target, private_key.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                target.write(chunk)
        os.chmod(temporary_key, 0o600)
        server_thread.start()
        if not server_ready.wait(timeout=3) or not askpass_socket.exists():
            raise HPCAccessError("Could not initialize the one-time SSH passphrase channel.", 503)

        env = os.environ.copy()
        env["SSH_AUTH_SOCK"] = str(agent_socket)
        env["SSH_ASKPASS"] = str(settings.hpc_ssh_askpass_program)
        env["SSH_ASKPASS_REQUIRE"] = "force"
        env["DISPLAY"] = env.get("DISPLAY") or "spi:0"
        env["SPI_SSH_ASKPASS_SOCKET"] = str(askpass_socket)

        ssh_add = _find_executable("ssh-add")
        result = _run_local(
            [ssh_add, "-t", str(max(1, lifetime_seconds)), str(temporary_key)],
            timeout=45,
            env=env,
        )
        stop_server.set()
        server_thread.join(timeout=1.5)
        if result.returncode != 0:
            _record_failed_attempt()
            raise HPCAccessError(
                "Could not unlock the SSH private key. Check the passphrase and confirm that the key is in OpenSSH format.",
                422,
            )

        # Verify the expected identity was actually loaded before attempting HPC access.
        fingerprint_result = _run_local([_find_executable("ssh-keygen"), "-lf", str(public_key)])
        match = _FINGERPRINT_RE.search(fingerprint_result.stdout)
        if fingerprint_result.returncode != 0 or not match or match.group(0) not in _agent_fingerprints():
            _remove_identity(str(public_key))
            raise HPCAccessError("OpenSSH did not load the expected identity into the SPI agent.", 503)
        _clear_failed_attempts()
        return match.group(0)
    except HPCAccessError:
        raise
    except OSError as exc:
        raise HPCAccessError("SPI could not prepare the temporary SSH authentication environment.", 503) from exc
    finally:
        stop_server.set()
        if server_thread.is_alive():
            server_thread.join(timeout=1.5)
        # Best-effort clearing of the mutable passphrase buffer and temporary files.
        secret[:] = b"\x00" * len(secret)
        try:
            temporary_key.unlink(missing_ok=True)
            askpass_socket.unlink(missing_ok=True)
            request_dir.rmdir()
        except OSError:
            pass


def _remove_identity(public_key_path: str | None = None) -> None:
    try:
        if not public_key_path:
            profile = _active_profile()
            _, public_key, _ = validate_profile_files(profile)
            public_key_path = str(public_key)
        env = os.environ.copy()
        env["SSH_AUTH_SOCK"] = str(settings.hpc_agent_socket)
        _run_local([_find_executable("ssh-add"), "-d", public_key_path], timeout=10, env=env)
    except (HPCAccessError, HPCProfileError, OSError):
        # The lease guard still denies every SPI remote operation if removal fails.
        pass


def _expire_record(db: Session, record: HPCAccessLease) -> None:
    _remove_identity(record.public_key_path)
    record.state = "expired"
    db.commit()


def get_hpc_access_status(db: Session) -> dict:
    record = db.get(HPCAccessLease, 1)
    profile_name = None
    profile_id = None
    try:
        profile = get_selected_profile(db)
        profile_name = profile.name
        profile_id = profile.id
    except HPCProfileError:
        pass

    if record is None:
        return {
            "state": "disconnected",
            "connected": False,
            "connectedAt": None,
            "expiresAt": None,
            "remainingSeconds": 0,
            "leaseMinutes": settings.hpc_access_lease_minutes,
            "profileId": profile_id,
            "profileName": profile_name,
        }

    now = _utc_now()
    expires_at = _normalise_utc(record.expires_at)
    if record.state == "connected" and expires_at <= now:
        _expire_record(db, record)
    elif record.state == "connected" and not _identity_is_loaded(record.fingerprint):
        record.state = "disconnected"
        db.commit()

    is_connected = record.state == "connected" and expires_at > now
    remaining = max(0, int((expires_at - now).total_seconds())) if is_connected else 0
    lease_minutes = max(1, int((_normalise_utc(record.expires_at) - _normalise_utc(record.connected_at)).total_seconds() / 60))
    return {
        "state": record.state,
        "connected": is_connected,
        "connectedAt": record.connected_at.isoformat() if record.connected_at else None,
        "expiresAt": expires_at.isoformat(),
        "remainingSeconds": remaining,
        "leaseMinutes": lease_minutes,
        "profileId": profile_id,
        "profileName": profile_name,
    }


def _connect_hpc_access_locked(
    db: Session,
    passphrase: str | None = None,
    profile_id: str | None = None,
) -> dict:
    profile = _active_profile()
    if passphrase is not None and not profile_id:
        raise HPCAccessError("The selected HPC profile is missing from the authentication request. Click Connect again.", 422)
    if profile_id is not None and profile_id != profile.id:
        raise HPCAccessError("The selected HPC connection changed. Close this prompt and click Connect again.", 409)
    if profile.lease_minutes > settings.hpc_access_lease_minutes:
        raise HPCAccessError(
            f"This profile's lease exceeds the configured SPI maximum of {settings.hpc_access_lease_minutes} minutes. Edit the profile before connecting.",
            422,
        )
    try:
        _, public_key, _ = validate_profile_files(profile)
    except HPCProfileError as exc:
        raise HPCAccessError(str(exc), 503) from exc
    fingerprint = _public_key_fingerprint(profile)
    record = db.get(HPCAccessLease, 1)
    now = _utc_now()

    if record is not None and record.state == "connected":
        current_expiry = _normalise_utc(record.expires_at)
        if current_expiry <= now:
            _expire_record(db, record)
        elif record.fingerprint == fingerprint and _identity_is_loaded(fingerprint):
            return get_hpc_access_status(db)
        else:
            _remove_identity(record.public_key_path)
            record.state = "disconnected"
            db.commit()

    # An agent identity without a current SPI lease is not trusted: remove it
    # and require a fresh, bounded-lifetime load through this endpoint.
    if _identity_is_loaded(fingerprint):
        _remove_identity(str(public_key))

    if passphrase is None:
        return {
            "state": "passphrase_required",
            "connected": False,
            "message": "Enter the private-key passphrase to connect to HPC.",
            "profileId": profile.id,
            "profileName": profile.name,
        }

    _check_attempt_limit()
    connected_at = _utc_now()
    expires_at = connected_at + timedelta(minutes=profile.lease_minutes)
    lifetime_seconds = max(1, int((expires_at - _utc_now()).total_seconds()))
    fingerprint = _load_identity_with_passphrase(profile, passphrase, lifetime_seconds)

    from app.services.hpc.ssh import HPCConnectionError, run_ssh

    try:
        probe = run_ssh(
            "echo SPI_HPC_ACCESS_OK && hostname",
            require_hpc_access=False,
            profile=profile,
        )
    except HPCConnectionError as exc:
        _remove_identity(str(public_key))
        raise HPCAccessError(f"SSH identity was loaded, but the HPC connection failed: {exc}", 503) from exc

    if "SPI_HPC_ACCESS_OK" not in probe.splitlines():
        _remove_identity(str(public_key))
        raise HPCAccessError("HPC did not return the expected connection confirmation.", 503)

    if record is None:
        record = HPCAccessLease(
            id=1,
            fingerprint=fingerprint,
            public_key_path=str(public_key),
            connected_at=connected_at,
            expires_at=expires_at,
            state="connected",
        )
        db.add(record)
    else:
        record.fingerprint = fingerprint
        record.public_key_path = str(public_key)
        record.connected_at = connected_at
        record.expires_at = expires_at
        record.state = "connected"
    db.commit()
    return get_hpc_access_status(db)



@contextmanager
def hpc_profile_mutation_lock():
    """Serialize profile changes and provisioning against connection changes."""
    if not _CONNECT_LOCK.acquire(blocking=False):
        raise HPCAccessError("An HPC connection or initialization operation is in progress. Try again after it finishes.", 409)
    try:
        yield
    finally:
        _CONNECT_LOCK.release()


def connect_hpc_access(
    db: Session,
    passphrase: str | None = None,
    profile_id: str | None = None,
) -> dict:
    """Serialize key loading so concurrent Connect clicks cannot race the singleton lease."""
    if not _CONNECT_LOCK.acquire(blocking=False):
        raise HPCAccessError("An HPC connection or initialization operation is already in progress.", 409)
    try:
        return _connect_hpc_access_locked(db, passphrase=passphrase, profile_id=profile_id)
    finally:
        _CONNECT_LOCK.release()


def get_hpc_access_remaining_seconds() -> int:
    """Return the current authoritative lease remainder, failing closed when inactive."""
    with SessionLocal() as db:
        record = db.get(HPCAccessLease, 1)
        if record is None or record.state != "connected":
            raise HPCAccessError("HPC access is not connected. Use Connect to HPC in SPI first.", 503)
        expires_at = _normalise_utc(record.expires_at)
        remaining = int((expires_at - _utc_now()).total_seconds())
        if remaining <= 0:
            _expire_record(db, record)
            raise HPCAccessError("HPC access lease expired. Reconnect to HPC to continue.", 503)
        if not _identity_is_loaded(record.fingerprint):
            record.state = "disconnected"
            db.commit()
            raise HPCAccessError("The SPI SSH identity is no longer loaded. Reconnect to HPC.", 503)
        return remaining

def disconnect_hpc_access(db: Session) -> dict:
    record = db.get(HPCAccessLease, 1)
    if record is not None:
        _remove_identity(record.public_key_path)
        record.state = "disconnected"
        db.commit()
    else:
        _remove_identity()
    return get_hpc_access_status(db)


def assert_hpc_access_active() -> None:
    """Fail closed before any remote SSH operation if the lease is absent or expired."""
    with SessionLocal() as db:
        record = db.get(HPCAccessLease, 1)
        if record is None or record.state != "connected":
            raise HPCAccessError("HPC access is not connected. Use Connect to HPC in SPI first.", 503)
        if _normalise_utc(record.expires_at) <= _utc_now():
            _expire_record(db, record)
            raise HPCAccessError("HPC access lease expired. Reconnect to HPC to continue.", 503)
        if not _identity_is_loaded(record.fingerprint):
            record.state = "disconnected"
            db.commit()
            raise HPCAccessError("The SPI SSH identity is no longer loaded. Reconnect to HPC.", 503)
