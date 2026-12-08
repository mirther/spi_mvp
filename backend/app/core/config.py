from pathlib import Path, PurePosixPath

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    database_path: Path = PROJECT_ROOT / "database" / "spi.db"

    # Legacy .env values are imported once into the HPC Connections table.
    hpc_host: str | None = None
    hpc_user: str | None = None
    hpc_port: int = 22
    hpc_root: str = "/home/your_cluster_username/spi"
    hpc_ssh_public_key_path: Path = Field(
        default_factory=lambda: Path.home() / ".ssh" / "spi_hpc.pub"
    )
    hpc_ssh_private_key_path: Path | None = None
    hpc_ssh_known_hosts_path: Path = Field(
        default_factory=lambda: Path.home() / ".ssh" / "known_hosts"
    )

    # In Docker this is /run/spi-ssh, backed by a read-only host directory mount.
    hpc_ssh_key_directory: Path = Path.home() / ".ssh"
    hpc_runtime_directory: Path = Path("/run/spi-runtime/app")
    hpc_agent_socket: Path = Path("/run/spi-agent/app/agent.sock")
    hpc_ssh_askpass_program: Path = Path(__file__).resolve().parents[1] / "services" / "hpc" / "ssh_askpass.py"
    hpc_access_lease_minutes: int = Field(default=120, ge=1, le=240)

    session_cookie_name: str = "spi_session"
    csrf_cookie_name: str = "spi_csrf"
    csrf_header_name: str = "X-SPI-CSRF"
    session_idle_minutes: int = 30
    session_absolute_hours: int = 8
    cookie_secure: bool = False
    browser_origins: str = (
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174,"
        "http://localhost:8000,http://127.0.0.1:8000,"
        "http://localhost:8080,http://127.0.0.1:8080"
    )

    model_config = SettingsConfigDict(
        env_file=PROJECT_ROOT / ".env",
        env_prefix="SPI_",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def allowed_browser_origins(self) -> list[str]:
        return [item.strip() for item in self.browser_origins.split(",") if item.strip()]

    @property
    def hpc_data_dir(self) -> PurePosixPath:
        return PurePosixPath(self.hpc_root) / "storage" / "data"

    @property
    def hpc_projects_dir(self) -> PurePosixPath:
        return PurePosixPath(self.hpc_root) / "projects"

    @property
    def hpc_tmp_dir(self) -> PurePosixPath:
        return PurePosixPath(self.hpc_root) / "tmp"

    @property
    def hpc_python(self) -> PurePosixPath:
        return PurePosixPath(self.hpc_root) / ".venv" / "bin" / "python"

    @property
    def hpc_worker_runner(self) -> PurePosixPath:
        return PurePosixPath(self.hpc_root) / "workers" / "runner.py"

    @property
    def database_url(self) -> URL:
        return URL.create("sqlite", database=str(self.database_path))


settings = Settings()
