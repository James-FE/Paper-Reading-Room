import unittest
from unittest.mock import Mock, call, patch

from stage_metrics import measure_stage


class StageMetrics(unittest.TestCase):
    def test_cpu_without_torch(self):
        with patch("stage_metrics.perf_counter", side_effect=[1, 1.25]):
            with measure_stage() as metrics:
                pass
        self.assertEqual(metrics, {"seconds": 0.25})

    def test_single_gpu_and_error_propagation(self):
        cuda = Mock()
        cuda.max_memory_allocated.return_value = 3 * 2**20
        cuda.max_memory_reserved.return_value = 4 * 2**20
        with self.assertRaisesRegex(ValueError, "stage failed"):
            with measure_stage(cuda) as metrics:
                raise ValueError("stage failed")
        self.assertEqual(
            cuda.mock_calls[:3], [call.synchronize(), call.reset_peak_memory_stats(), call.synchronize()]
        )
        self.assertEqual(metrics["allocated_MiB"], 3)
        self.assertEqual(metrics["reserved_MiB"], 4)
