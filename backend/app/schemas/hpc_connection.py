from __future__ import annotations

import re
from pathlib import PurePosixPath

from pydantic import BaseModel, ConfigDict, Field, field_validator


_HOST_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}[A-Za-z0-9]$|^[A-Za-z0-9]$")
_USER_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")


class HPCConnectionProfileWrite(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(min_length=1, max_length=64)
    remote_root: str = Field(min_length=1, max_length=1024)
    private_key_file: str = Field(min_length=1, max_length=512)
    public_key_file: str = Field(min_length=1, max_length=512)
    known_hosts_file: str = Field(min_length=1, max_length=512)
    lease_minutes: int = Field(default=120, ge=1, le=240)

    @field_validator("host")
    @classmethod
    def validate_host(cls, value: str) -> str:
        if not _HOST_RE.fullmatch(value) or value.startswith("-"):
            raise ValueError("Enter a hostname or IP address without a scheme or path.")
        return value

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        if not _USER_RE.fullmatch(value):
            raise ValueError("Username may contain letters, numbers, underscore, dot and hyphen.")
        return value

    @field_validator("remote_root")
    @classmethod
    def validate_remote_root(cls, value: str) -> str:
        if "\x00" in value or "\n" in value or "\r" in value:
            raise ValueError("Remote directory contains unsupported characters.")
        path = PurePosixPath(value)
        if not path.is_absolute() or ".." in path.parts:
            raise ValueError("Remote directory must be an absolute path without '..'.")
        return str(path)

    @field_validator("private_key_file", "public_key_file", "known_hosts_file")
    @classmethod
    def validate_relative_file(cls, value: str) -> str:
        if "\x00" in value or "\n" in value or "\r" in value:
            raise ValueError("SSH file path contains unsupported characters.")
        normalized = value.replace("\\", "/")
        path = PurePosixPath(normalized)
        if path.is_absolute() or not path.parts or any(part in {"", ".", ".."} for part in path.parts):
            raise ValueError("SSH file paths must be relative to the mounted SSH directory and cannot contain '..'.")
        return str(path)
