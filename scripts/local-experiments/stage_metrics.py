"""Measure one local experiment stage. No training, imports of torch or file writes."""

from contextlib import contextmanager
from time import perf_counter


@contextmanager
def measure_stage(cuda=None):
    """Pass torch.cuda for one device. CUDA peak counters are reset on entry."""
    metrics = {}
    if cuda is not None:
        cuda.synchronize()
        cuda.reset_peak_memory_stats()
    start = perf_counter()
    try:
        yield metrics
    finally:
        if cuda is not None:
            cuda.synchronize()
        metrics["seconds"] = perf_counter() - start
        if cuda is not None:
            metrics["allocated_MiB"] = cuda.max_memory_allocated() / 2**20
            metrics["reserved_MiB"] = cuda.max_memory_reserved() / 2**20
