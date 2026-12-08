from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class HPCConnectionProfile(Base):
    """A saved SSH/HPC endpoint. Key paths are relative to the mounted SSH directory."""

    __tablename__ = "hpc_connection_profiles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    host: Mapped[str] = mapped_column(String(255), nullable=False)
    port: Mapped[int] = mapped_column(Integer, default=22, nullable=False)
    username: Mapped[str] = mapped_column(String(64), nullable=False)
    remote_root: Mapped[str] = mapped_column(String(1024), nullable=False)
    private_key_file: Mapped[str] = mapped_column(String(512), nullable=False)
    public_key_file: Mapped[str] = mapped_column(String(512), nullable=False)
    known_hosts_file: Mapped[str] = mapped_column(String(512), nullable=False)
    lease_minutes: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class HPCConnectionSelection(Base):
    """Singleton pointer to the connection profile currently selected in SPI."""

    __tablename__ = "hpc_connection_selection"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    profile_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("hpc_connection_profiles.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
