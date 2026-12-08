from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(slots=True)
class WorkingDataset:
    # Source file
    source_path: str

    # Seismic data: [trace_count, samples_per_trace]
    samples: np.ndarray

    # Complete raw SEG-Y trace headers: [trace_count, 240]
    trace_headers: np.ndarray

    # Original trace positions in the source file
    trace_indices: np.ndarray

    # Original textual headers (main + extended), raw bytes
    textual_headers: tuple[bytes, ...]

    # Original 400-byte binary reel header
    binary_header: bytes

    # File and sampling metadata
    metadata: dict[str, Any]

    @property
    def trace_count(self) -> int:
        return self.samples.shape[0]

    @property
    def samples_per_trace(self) -> int:
        return self.samples.shape[1]

    def reorder_traces(self, order: np.ndarray) -> None:
        """
        Reorder traces, headers and original trace indices together.

        `order` contains positions in the current WorkingDataset,
        not original SEG-Y trace numbers.
        """

        order = np.asarray(order)

        if order.ndim != 1:
            raise ValueError("Trace order must be one-dimensional.")

        if not np.issubdtype(order.dtype, np.integer):
            raise ValueError("Trace order must contain integers.")

        order = order.astype(np.int64, copy=False)

        expected = np.arange(self.trace_count)

        if order.size != self.trace_count:
            raise ValueError("Trace order has an incorrect length.")

        if not np.array_equal(np.sort(order), expected):
            raise ValueError(
                "Trace order must be a permutation of all trace positions."
            )

        # Apply exactly the same permutation to all trace-aligned arrays.
        self.samples = self.samples[order].copy()

        self.trace_headers = self.trace_headers[order].copy()

        self.trace_indices = self.trace_indices[order].copy()

    def summary(self) -> dict:
        return {
            "source_path": self.source_path,
            "trace_count": self.trace_count,
            "samples_per_trace": self.samples_per_trace,
            "samples_shape": list(self.samples.shape),
            "samples_dtype": str(self.samples.dtype),
            "trace_headers_shape": list(
                self.trace_headers.shape
            ),
            "trace_headers_dtype": str(
                self.trace_headers.dtype
            ),
            "trace_indices_shape": list(
                self.trace_indices.shape
            ),
            "textual_header_count": len(
                self.textual_headers
            ),
            "binary_header_size": len(
                self.binary_header
            ),
            "memory_bytes": (
                self.samples.nbytes
                + self.trace_headers.nbytes
                + self.trace_indices.nbytes
                + sum(len(header) for header in self.textual_headers)
                + len(self.binary_header)
            ),
        }