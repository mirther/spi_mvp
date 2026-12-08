"""Locate the host OpenSSH tools used by SPI.

The backend, key-agent checks, SSH commands, and SFTP transfers should use the
same platform-native OpenSSH installation wherever possible.
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path


def find_openssh_executable(name: str) -> str:
    """Return an absolute path to an OpenSSH executable.

    On Windows, prefer the inbox Windows OpenSSH directory. On Unix-like
    systems, use the executable resolved through PATH. The caller should use
    this helper for ssh, ssh-add, and ssh-keygen rather than resolving those programs
    independently.
    """
    tool = Path(name).name
    if tool.lower().endswith(".exe"):
        tool = tool[:-4]

    if os.name == "nt":
        windir = os.environ.get("WINDIR", r"C:\Windows")
        candidate = Path(windir) / "System32" / "OpenSSH" / f"{tool}.exe"
        if candidate.is_file():
            return str(candidate)
        located = shutil.which(f"{tool}.exe") or shutil.which(tool)
    else:
        located = shutil.which(tool)

    if located:
        return str(Path(located).resolve())

    suffix = ".exe" if os.name == "nt" else ""
    raise FileNotFoundError(f"OpenSSH executable '{tool}{suffix}' was not found on PATH.")
