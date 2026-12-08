"""Provision the worker package bundled with SPI onto a connected HPC cluster."""
from __future__ import annotations

import hashlib
import io
import tarfile
import uuid
from pathlib import Path, PurePosixPath
from shlex import quote

from app.services.hpc.profiles import HPCProfileConfig
from app.services.hpc.ssh import HPCConnectionError, run_ssh, run_ssh_with_input


class HPCProvisioningError(RuntimeError):
    def __init__(self, message: str, status_code: int = 503):
        super().__init__(message)
        self.status_code = status_code


_BACKEND_ROOT = Path(__file__).resolve().parents[3]
_HPC_SOURCE_ROOT = _BACKEND_ROOT / "hpc"
_WORKERS_SOURCE = _HPC_SOURCE_ROOT / "workers"
_REQUIREMENTS_SOURCE = _HPC_SOURCE_ROOT / "requirements.txt"
_MAX_ARCHIVE_BYTES = 8 * 1024 * 1024
_STATUS_TIMEOUT_SECONDS = 60
_TRANSFER_TIMEOUT_SECONDS = 120
_PROVISION_TIMEOUT_SECONDS = 900

_REQUIRED_WORKER_FILES = (
    "runner.py",
    "registry.py",
    "modules/segyin.py",
    "modules/segyout.py",
    "runtime/pipeline_executor.py",
    "runtime/execution_context.py",
    "runtime/working_dataset.py",
)


def _safe_remote_root(profile: HPCProfileConfig) -> PurePosixPath:
    root = profile.root
    if not root.is_absolute() or root == PurePosixPath("/") or ".." in root.parts:
        raise HPCProvisioningError(
            "The remote SPI directory must be an absolute, non-root path without '..'.",
            422,
        )
    return root


def _source_files() -> list[Path]:
    if not _WORKERS_SOURCE.is_dir() or not _REQUIREMENTS_SOURCE.is_file():
        raise HPCProvisioningError("The local backend/hpc worker package is incomplete.", 500)

    files = [_REQUIREMENTS_SOURCE]
    for path in sorted(_WORKERS_SOURCE.rglob("*")):
        if path.is_symlink():
            raise HPCProvisioningError(
                "The local HPC worker package contains a symbolic link; deployment was stopped.",
                500,
            )
        if path.is_file() and path.suffix != ".pyc" and "__pycache__" not in path.parts:
            files.append(path)

    for relative in _REQUIRED_WORKER_FILES:
        if not (_WORKERS_SOURCE / relative).is_file():
            raise HPCProvisioningError(f"The local HPC worker package is missing {relative}.", 500)
    return files


def _build_worker_archive() -> tuple[bytes, str]:
    """Create a bounded in-memory archive containing backend/hpc only."""
    files = _source_files()
    digest = hashlib.sha256()
    for path in files:
        relative = (
            "requirements.txt"
            if path == _REQUIREMENTS_SOURCE
            else path.relative_to(_WORKERS_SOURCE).as_posix()
        )
        digest.update(relative.encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    package_sha256 = digest.hexdigest()

    output = io.BytesIO()
    try:
        with tarfile.open(fileobj=output, mode="w:gz", format=tarfile.PAX_FORMAT) as archive:
            for path in files:
                relative = (
                    "workers/requirements.txt"
                    if path == _REQUIREMENTS_SOURCE
                    else f"workers/{path.relative_to(_WORKERS_SOURCE).as_posix()}"
                )
                archive.add(path, arcname=relative, recursive=False)

            marker = (
                '{"managed_by":"SPI","manifest_version":1,'
                f'"source_sha256":"{package_sha256}"' + "}\n"
            ).encode("utf-8")
            marker_info = tarfile.TarInfo("workers/.spi-managed.json")
            marker_info.size = len(marker)
            marker_info.mode = 0o644
            archive.addfile(marker_info, io.BytesIO(marker))
    except (OSError, tarfile.TarError) as exc:
        raise HPCProvisioningError("Could not package the local HPC worker source.", 500) from exc

    archive_bytes = output.getvalue()
    if len(archive_bytes) > _MAX_ARCHIVE_BYTES:
        raise HPCProvisioningError("The HPC worker package is unexpectedly large; deployment was stopped.", 500)
    return archive_bytes, package_sha256


def get_hpc_worker_status(profile: HPCProfileConfig) -> dict:
    """Check remote directories, worker files, venv, dependencies and runner."""
    root = _safe_remote_root(profile)
    python_path = root / ".venv" / "bin" / "python"
    runner_path = root / "workers" / "runner.py"

    directory_checks = {
        "root": ".",
        "workers": "workers",
        "data": "storage/data",
        "projects": "projects",
        "tmp": "tmp",
    }
    lines = [
        f"root={quote(str(root))}",
        f"python={quote(str(python_path))}",
        f"runner={quote(str(runner_path))}",
        "check_dir() { if [ -d \"$2\" ] && [ -w \"$2\" ]; then printf '%s=ok\\n' \"$1\"; else printf '%s=missing\\n' \"$1\"; fi; }",
        "check_file() { if [ -f \"$2\" ]; then printf '%s=ok\\n' \"$1\"; else printf '%s=missing\\n' \"$1\"; fi; }",
    ]
    for key, relative in directory_checks.items():
        lines.append(f"check_dir {key} \"$root/{relative}\"")
    lines.append('if [ -x "$python" ]; then printf "python=ok\\n"; else printf "python=missing\\n"; fi')

    for relative in _REQUIRED_WORKER_FILES:
        lines.append(f'check_file "file:{relative}" "$root/workers/{relative}"')
    lines.append('check_file "file:requirements.txt" "$root/workers/requirements.txt"')
    lines.extend([
        'if [ -x "$python" ] && "$python" -c \'import numpy, segyio\' >/dev/null 2>&1; then printf "dependencies=ok\\n"; else printf "dependencies=missing\\n"; fi',
        'if [ -x "$python" ] && [ -f "$runner" ]; then help_output=$("$python" "$runner" --help 2>&1) || help_output=""; if printf "%s\\n" "$help_output" | grep -q -- "--request"; then printf "runner=ok\\n"; else printf "runner=invalid\\n"; fi; else printf "runner=missing\\n"; fi',
    ])

    try:
        output = run_ssh("\n".join(lines), profile=profile, timeout_seconds=_STATUS_TIMEOUT_SECONDS)
    except HPCConnectionError as exc:
        raise HPCProvisioningError(str(exc), 503) from exc

    results: dict[str, str] = {}
    for line in output.splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            results[key.strip()] = value.strip()

    missing = [label for key, label in directory_checks.items() if results.get(key) != "ok"]
    if results.get("python") != "ok":
        missing.append("python")
    if results.get("runner") != "ok":
        missing.append("runner")
    if results.get("dependencies") != "ok":
        missing.append("dependencies")
    for relative in (*_REQUIRED_WORKER_FILES, "requirements.txt"):
        if results.get(f"file:{relative}") != "ok":
            missing.append(f"workers/{relative}")

    ready = not missing
    any_installation = any(
        results.get(key) == "ok"
        for key in ("workers", "python", "file:runner.py")
    )
    state = "ready" if ready else ("incomplete" if any_installation else "not_initialized")
    return {
        "state": state,
        "ready": ready,
        "remoteRoot": str(root),
        "pythonPath": str(python_path),
        "runnerPath": str(runner_path),
        "missing": missing,
        "checks": results,
    }


def _remote_prepare_command(root: PurePosixPath, stage: PurePosixPath) -> str:
    root_q = quote(str(root))
    stage_q = quote(str(stage))
    return f"""set -eu
umask 077
root={root_q}
stage={stage_q}
if [ "$root" = "/" ]; then echo "SPI_ROOT_INVALID: remote root cannot be /" >&2; exit 40; fi
if [ -L "$root" ]; then echo "SPI_ROOT_SYMLINK: remote root must not be a symbolic link" >&2; exit 41; fi
mkdir -p "$root"
for relative in storage storage/data projects tmp; do
  candidate="$root/$relative"
  if [ -L "$candidate" ]; then echo "SPI_DIRECTORY_SYMLINK: $relative is a symbolic link; refusing to use it" >&2; exit 42; fi
done
if ! command -v tar >/dev/null 2>&1; then echo "SPI_TAR_MISSING: tar is required on the HPC login node" >&2; exit 48; fi
if ! command -v python3 >/dev/null 2>&1; then echo "SPI_PYTHON3_MISSING: python3 was not found on the HPC login node" >&2; exit 49; fi
if ! python3 -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)'; then
  echo "SPI_PYTHON_VERSION: SPI workers require Python 3.10 or newer" >&2
  exit 50
fi
if ! python3 -m venv --help >/dev/null 2>&1; then
  echo "SPI_VENV_UNAVAILABLE: Python virtual-environment support is unavailable on the HPC login node" >&2
  exit 51
fi
mkdir -p "$root/storage/data" "$root/projects" "$root/tmp"
for candidate in "$root" "$root/storage/data" "$root/projects" "$root/tmp"; do
  if [ ! -d "$candidate" ] || [ ! -w "$candidate" ]; then echo "SPI_DIRECTORY_NOT_WRITABLE: $candidate" >&2; exit 43; fi
done
if [ -L "$root/workers" ]; then echo "SPI_WORKERS_SYMLINK: refusing to replace a symbolic link" >&2; exit 44; fi
if [ -L "$root/.venv" ]; then echo "SPI_VENV_SYMLINK: .venv must not be a symbolic link" >&2; exit 47; fi
workers_nonempty=0
if [ -d "$root/workers" ]; then
  for entry in "$root/workers"/* "$root/workers"/.[!.]* "$root/workers"/..?*; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then workers_nonempty=1; break; fi
  done
fi
workers_managed=0
if [ -f "$root/workers/.spi-managed.json" ] && grep -q '"managed_by":"SPI"' "$root/workers/.spi-managed.json"; then workers_managed=1; fi
if [ "$workers_nonempty" -eq 1 ] && [ "$workers_managed" -ne 1 ]; then
  echo "SPI_WORKERS_DIR_CONFLICT: workers/ already contains files not managed by SPI; move or back them up before initializing" >&2
  exit 45
fi
if [ -e "$root/.venv" ] && [ ! -f "$root/.spi-venv-managed" ]; then
  echo "SPI_VENV_DIR_CONFLICT: .venv already exists but is not managed by SPI; preserve it and choose an empty SPI directory or move it aside before initializing" >&2
  exit 46
fi
if [ -f "$root/.spi-venv-managed" ] && [ ! -x "$root/.venv/bin/python" ]; then rm -rf "$root/.venv"; fi
mkdir -m 700 -p "$stage/payload"
printf '%s\\n' SPI_HPC_PREFLIGHT_OK
"""


def _remote_install_command(root: PurePosixPath, stage: PurePosixPath, token: str) -> str:
    root_q = quote(str(root))
    stage_q = quote(str(stage))
    token_q = quote(token)
    return f"""set -eu
root={root_q}
stage={stage_q}
token={token_q}
venv="$root/.venv"
python="$venv/bin/python"
created_venv=0
workers_backup=""
cleanup() {{
  result=$?
  rm -rf "$stage" 2>/dev/null || true
  if [ "$result" -ne 0 ] && [ "$created_venv" -eq 1 ]; then
    rm -rf "$venv" 2>/dev/null || true
    rm -f "$root/.spi-venv-managed" 2>/dev/null || true
  fi
  if [ "$result" -ne 0 ] && [ -n "$workers_backup" ] && [ -d "$workers_backup" ]; then
    if [ -e "$root/workers" ] && [ -f "$root/workers/.spi-managed.json" ] && grep -q '"managed_by":"SPI"' "$root/workers/.spi-managed.json"; then
      rm -rf "$root/workers" 2>/dev/null || true
    fi
    if [ ! -e "$root/workers" ]; then
      mv "$workers_backup" "$root/workers" 2>/dev/null || true
    fi
  fi
}}
trap cleanup EXIT
archive="$stage/workers.tar.gz"
payload="$stage/payload"
if [ ! -s "$archive" ]; then echo "SPI_ARCHIVE_MISSING: worker package transfer did not complete" >&2; exit 50; fi
if ! tar -xzf "$archive" -C "$payload"; then echo "SPI_ARCHIVE_INVALID: could not extract the worker package" >&2; exit 54; fi
for relative in runner.py registry.py modules/segyin.py modules/segyout.py runtime/pipeline_executor.py runtime/execution_context.py runtime/working_dataset.py requirements.txt .spi-managed.json; do
  if [ ! -f "$payload/workers/$relative" ]; then echo "SPI_PACKAGE_INCOMPLETE: missing workers/$relative" >&2; exit 55; fi
done
if [ -L "$venv" ]; then echo "SPI_VENV_SYMLINK: refusing to use a symbolic link for .venv" >&2; exit 66; fi
if [ -x "$python" ] && [ -f "$root/.spi-venv-managed" ]; then
  :
elif [ -e "$venv" ] && [ ! -f "$root/.spi-venv-managed" ]; then
  echo "SPI_VENV_DIR_CONFLICT: .venv exists but is not managed by SPI; it was not modified" >&2
  exit 56
else
  printf '%s\\n' "managed-by=SPI" > "$root/.spi-venv-managed"
  chmod 600 "$root/.spi-venv-managed"
  created_venv=1
  if ! python3 -m venv "$venv"; then echo "SPI_VENV_CREATE_FAILED: Python venv support is unavailable; install the cluster's Python venv package" >&2; exit 57; fi
fi
if ! "$python" -m pip --version >/dev/null 2>&1; then
  echo "SPI_PIP_MISSING: pip is unavailable in the remote virtual environment" >&2
  exit 58
fi
if ! "$python" -m pip install --disable-pip-version-check --no-input -r "$payload/workers/requirements.txt"; then
  echo "SPI_DEPENDENCY_INSTALL_FAILED: pip could not install workers/requirements.txt; check HPC package-network access or its Python module setup" >&2
  exit 59
fi
if ! "$python" -c 'import numpy, segyio'; then
  echo "SPI_DEPENDENCY_VERIFY_FAILED: numpy or segyio could not be imported" >&2
  exit 60
fi
help_output=$("$python" "$payload/workers/runner.py" --help 2>&1) || {{ printf '%s\\n' "$help_output" >&2; echo "SPI_RUNNER_CHECK_FAILED: worker runner could not start" >&2; exit 61; }}
if ! printf '%s\\n' "$help_output" | grep -q -- '--request'; then
  echo "SPI_RUNNER_ARGUMENT_MISSING: runner does not support --request" >&2
  exit 62
fi
if [ -L "$root/workers" ]; then echo "SPI_WORKERS_SYMLINK: refusing to replace a symbolic link" >&2; exit 63; fi
workers_nonempty=0
if [ -d "$root/workers" ]; then
  for entry in "$root/workers"/* "$root/workers"/.[!.]* "$root/workers"/..?*; do
    if [ -e "$entry" ] || [ -L "$entry" ]; then workers_nonempty=1; break; fi
  done
fi
workers_managed=0
if [ -f "$root/workers/.spi-managed.json" ] && grep -q '"managed_by":"SPI"' "$root/workers/.spi-managed.json"; then workers_managed=1; fi
if [ "$workers_nonempty" -eq 1 ]; then
  if [ "$workers_managed" -ne 1 ]; then
    echo "SPI_WORKERS_DIR_CONFLICT: workers/ contains existing files not managed by SPI; nothing was overwritten" >&2
    exit 64
  fi
  workers_backup="$root/.spi-workers-backup-$token"
  mv "$root/workers" "$workers_backup"
else
  rmdir "$root/workers" 2>/dev/null || true
fi
if ! mv "$payload/workers" "$root/workers"; then
  if [ -n "$workers_backup" ] && [ -d "$workers_backup" ]; then mv "$workers_backup" "$root/workers"; workers_backup=""; fi
  echo "SPI_WORKERS_DEPLOY_FAILED: could not place worker files in the remote SPI directory" >&2
  exit 65
fi
# Keep the venv ownership marker after success so SPI can repair its own venv.
created_venv=0
printf 'SPI_HPC_INSTALL_OK\\n'
"""


def initialize_hpc_environment(profile: HPCProfileConfig) -> dict:
    """Create remote directories, deploy bundled workers, create venv and install deps."""
    root = _safe_remote_root(profile)
    current_status = get_hpc_worker_status(profile)
    if current_status["ready"]:
        return {
            "initialized": True,
            "alreadyInitialized": True,
            "remoteRoot": str(root),
            "status": current_status,
        }

    archive_bytes, package_sha256 = _build_worker_archive()
    token = uuid.uuid4().hex
    stage = root / f".spi-provision-{token}"
    archive_path = stage / "workers.tar.gz"

    try:
        preflight = run_ssh(
            _remote_prepare_command(root, stage),
            profile=profile,
            timeout_seconds=60,
        )
        if "SPI_HPC_PREFLIGHT_OK" not in preflight.splitlines():
            raise HPCProvisioningError("HPC did not confirm that the remote directories are ready.", 503)

        run_ssh_with_input(
            f"umask 077 && cat > {quote(str(archive_path))}",
            archive_bytes,
            profile=profile,
            timeout_seconds=_TRANSFER_TIMEOUT_SECONDS,
        )
        output = run_ssh(
            _remote_install_command(root, stage, token),
            profile=profile,
            timeout_seconds=_PROVISION_TIMEOUT_SECONDS,
        )
        if "SPI_HPC_INSTALL_OK" not in output.splitlines():
            raise HPCProvisioningError("HPC worker installation did not return its completion marker.", 503)
    except HPCConnectionError as exc:
        # A failed upload may leave a partial archive in the private staging dir.
        try:
            run_ssh(f"rm -rf {quote(str(stage))}", profile=profile, timeout_seconds=30)
        except HPCConnectionError:
            pass
        message = str(exc)
        conflict_markers = (
            "SPI_WORKERS_DIR_CONFLICT",
            "SPI_WORKERS_SYMLINK",
            "SPI_VENV_DIR_CONFLICT",
            "SPI_VENV_SYMLINK",
            "SPI_ROOT_INVALID",
            "SPI_ROOT_SYMLINK",
            "SPI_DIRECTORY_SYMLINK",
            "SPI_DIRECTORY_NOT_WRITABLE",
        )
        status_code = 409 if any(marker in message for marker in conflict_markers) else 503
        raise HPCProvisioningError(message, status_code) from exc

    # This check is intentionally independent of the install script's own checks.
    status = get_hpc_worker_status(profile)
    if not status["ready"]:
        missing = ", ".join(status["missing"])
        backup_path = root / f".spi-workers-backup-{token}"
        raise HPCProvisioningError(
            "HPC installation finished but independent verification failed. "
            f"Missing or invalid: {missing}. If an older SPI-managed workers directory "
            f"was replaced, its backup was retained at {backup_path}.",
            503,
        )

    # Delete an old SPI-managed package only after independent verification.
    cleanup_warning = None
    backup_path = root / f".spi-workers-backup-{token}"
    try:
        run_ssh(f"rm -rf {quote(str(backup_path))}", profile=profile, timeout_seconds=30)
    except HPCConnectionError:
        cleanup_warning = (
            "HPC initialized successfully, but the previous worker backup could not be removed. "
            f"Check {backup_path} after confirming no jobs depend on it."
        )

    result = {
        "initialized": True,
        "alreadyInitialized": False,
        "remoteRoot": str(root),
        "packageSha256": package_sha256,
        "status": status,
    }
    if cleanup_warning:
        result["cleanupWarning"] = cleanup_warning
    return result
