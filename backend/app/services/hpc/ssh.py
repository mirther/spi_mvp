from __future__ import annotations

import os
import subprocess

from app.core.config import settings
from app.services.hpc.openssh import find_openssh_executable
from app.services.hpc.profiles import HPCProfileConfig, HPCProfileError, get_selected_profile, resolve_profile_file


class HPCConnectionError(Exception):
    pass


def _find_ssh_executable() -> str:
    try:
        return find_openssh_executable("ssh")
    except FileNotFoundError as exc:
        raise HPCConnectionError(str(exc)) from exc


def _ssh_profile_options(profile: HPCProfileConfig) -> list[str]:
    try:
        private_key = resolve_profile_file(profile, "private_key_file")
        known_hosts = resolve_profile_file(profile, "known_hosts_file")
    except HPCProfileError as exc:
        raise HPCConnectionError(str(exc)) from exc
    return [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=10",
        "-o", "StrictHostKeyChecking=yes",
        "-o", f"UserKnownHostsFile={known_hosts}",
        "-o", "GlobalKnownHostsFile=/dev/null",
        "-o", "IdentitiesOnly=yes",
        "-o", "PasswordAuthentication=no",
        "-o", "KbdInteractiveAuthentication=no",
        "-i", str(private_key),
    ]


def _resolve_command_timeout(timeout_seconds: int, require_hpc_access: bool) -> int:
    if timeout_seconds < 1:
        raise HPCConnectionError("SSH command timeout must be positive.")
    if not require_hpc_access:
        return timeout_seconds

    from app.services.hpc.access import (
        HPCAccessError,
        assert_hpc_access_active,
        get_hpc_access_remaining_seconds,
    )
    try:
        assert_hpc_access_active()
        remaining = get_hpc_access_remaining_seconds()
    except HPCAccessError as exc:
        raise HPCConnectionError(str(exc)) from exc
    return max(1, min(timeout_seconds, remaining))


def _run_ssh_command(
    command: str,
    *,
    profile: HPCProfileConfig,
    timeout_seconds: int,
    input_data: bytes | None = None,
) -> str:
    ssh_executable = _find_ssh_executable()
    destination = f"{profile.username}@{profile.host}"
    ssh_command = [ssh_executable, "-T"]
    # Normal commands must not inherit backend stdin. The worker-archive transfer
    # deliberately streams bytes through stdin to a single fixed remote command.
    if input_data is None:
        ssh_command.append("-n")
    ssh_command.extend([
        "-p", str(profile.port),
        *_ssh_profile_options(profile),
        destination,
        command,
    ])

    env = os.environ.copy()
    env["SSH_AUTH_SOCK"] = str(settings.hpc_agent_socket)
    run_options = {
        "capture_output": True,
        "text": False,
        "timeout": timeout_seconds,
        "check": False,
        "env": env,
    }
    if input_data is None:
        run_options["stdin"] = subprocess.DEVNULL
    else:
        run_options["input"] = input_data

    try:
        result = subprocess.run(ssh_command, **run_options)
    except subprocess.TimeoutExpired as exc:
        raise HPCConnectionError(f"SSH command timed out after {timeout_seconds} seconds.") from exc
    except OSError as exc:
        raise HPCConnectionError(f"Could not run OpenSSH: {exc}") from exc

    stdout = (result.stdout or b"").decode("utf-8", errors="replace")
    stderr = (result.stderr or b"").decode("utf-8", errors="replace")
    if result.returncode != 0:
        if "Host key verification failed" in stderr:
            raise HPCConnectionError(
                "HPC host-key verification failed. Verify the server fingerprint and update the profile's known-hosts file."
            )
        # Never echo stdin in error messages. For provisioning, stdin is a worker
        # archive, not a credential; keeping it out of diagnostics is still safer.
        raise HPCConnectionError(stderr.strip() or "SSH command failed.")
    return stdout.strip()


def _resolve_active_profile(profile: HPCProfileConfig | None) -> HPCProfileConfig:
    try:
        return profile or get_selected_profile()
    except HPCProfileError as exc:
        raise HPCConnectionError(str(exc)) from exc


def run_ssh(
    command: str,
    *,
    require_hpc_access: bool = True,
    profile: HPCProfileConfig | None = None,
    timeout_seconds: int = 30,
) -> str:
    timeout = _resolve_command_timeout(timeout_seconds, require_hpc_access)
    active_profile = _resolve_active_profile(profile)
    return _run_ssh_command(
        command,
        profile=active_profile,
        timeout_seconds=timeout,
    )


def run_ssh_with_input(
    command: str,
    input_data: bytes,
    *,
    require_hpc_access: bool = True,
    profile: HPCProfileConfig | None = None,
    timeout_seconds: int = 120,
) -> str:
    """Stream bytes to one SSH command, used only for the bundled worker archive."""
    timeout = _resolve_command_timeout(timeout_seconds, require_hpc_access)
    active_profile = _resolve_active_profile(profile)
    return _run_ssh_command(
        command,
        profile=active_profile,
        timeout_seconds=timeout,
        input_data=input_data,
    )
