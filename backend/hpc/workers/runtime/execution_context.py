from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True, slots=True)
class ExecutionContext:
    """Paths and identifiers for one isolated SPI pipeline run."""

    project_id: str
    project_name: str
    run_id: str
    spi_root: Path
    data_directory: Path
    run_directory: Path
    request_path: Path

    @property
    def status_path(self) -> Path:
        return self.run_directory / "status.json"

    @property
    def result_path(self) -> Path:
        return self.run_directory / "result.json"
