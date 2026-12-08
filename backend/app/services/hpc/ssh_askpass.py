#!/usr/bin/env python3
"""OpenSSH askpass bridge: reads one passphrase from a private Unix socket.

The passphrase is never stored in an environment variable, argv or file. The
socket pathname is per-request and the socket lives in a private runtime dir.
"""
from __future__ import annotations

import os
import socket
import sys


SOCKET_ENV = "SPI_SSH_ASKPASS_SOCKET"
MAGIC = b"SPI-SSH-ASKPASS-V1\n"


def main() -> int:
    path = os.environ.get(SOCKET_ENV)
    if not path:
        return 1
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.settimeout(10)
            client.connect(path)
            client.sendall(MAGIC)
            chunks = bytearray()
            while len(chunks) <= 8192:
                block = client.recv(2048)
                if not block:
                    break
                chunks.extend(block)
            if not chunks or len(chunks) > 8192:
                return 1
            sys.stdout.buffer.write(chunks)
            sys.stdout.buffer.flush()
            return 0
    except (OSError, TimeoutError):
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
