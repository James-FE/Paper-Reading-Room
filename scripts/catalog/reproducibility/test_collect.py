"""Offline regression checks. Run with python -B -m unittest discover -s scripts/catalog/reproducibility."""

import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock

from collect import Cache, UNKNOWN, analyze, export, fulltext, papers, values


def row(text, pdf="", paths=(), readme="", public=None):
    p = dict(doi="10.1234/test", title="=example", abstract=text, zh="测试")
    full = dict(pages=[pdf] if pdf else [], url="https://example.org", status="ok" if pdf else UNKNOWN)
    body = ('"/example/repo" {"path":"README.md"}<article>' + readme + "</article>").encode()
    return analyze(p, full, body, public or {}, "2026-01-01", (paths, "https://api.github.com/example"))


LINK = "Our code is available at https://github.com/example/repo."


class Audit(unittest.TestCase):
    def test_selection(self):
        records = papers("kdd-2026", "tf")
        self.assertEqual(len(records), 84)
        self.assertEqual(len({r["doi"].lower() for r in records}), 84)

    def test_attribution(self):
        r = row("Baseline code is available at https://github.com/example/repo.")
        self.assertEqual(r["code"]["url"], UNKNOWN)
        self.assertEqual(
            row("We compare baselines. " + LINK)["code"]["url"], "https://github.com/example/repo"
        )
        self.assertEqual(row("We will release our code.")["code"]["status"], "作者承诺公开但尚未确认")

    def test_planned_commands(self):
        r = row(LINK, readme="Code will be released soon. Training python train.py")
        self.assertEqual(r["code"]["status"], "作者承诺公开但尚未确认")
        self.assertEqual(r["code"]["training"], UNKNOWN)
        self.assertEqual(row(LINK, paths=["lib/TrainInits.py"])["code"]["training"], UNKNOWN)

    def test_context(self):
        r = row("Related work reports experiments on ETTh1. For example, Traffic.")
        self.assertFalse(r["datasets"])
        self.assertIn("ETTh1", r["mentions"])
        self.assertEqual(r["hardware"]["gpu"], UNKNOWN)
        self.assertEqual(r["category"], "信息不足")

    def test_evidence(self):
        r = row(
            LINK,
            "We use two benchmark datasets (ETTh1 and ETTh2).",
            ["src/train.py", "eval.sh", "requirements.txt"],
            public={"ETTh1": {}, "ETTh2": {}},
        )
        self.assertEqual(r["category"], "优先调查")
        self.assertEqual(r["datasets"][0]["evidence"]["page_or_section"], 1)
        self.assertEqual(r["code"]["evidence"]["training"]["snippet"], "src/train.py")
        self.assertEqual(r["code"]["evaluation"], "yes")
        self.assertEqual(
            row("We use two benchmark datasets (ETTh1 and ETTh2).", public={"ETTh1": {}})["main_public"],
            UNKNOWN,
        )

    def test_private(self):
        r = row("We use a proprietary dataset for evaluation.")
        self.assertEqual(r["category"], "存在明确障碍")
        self.assertNotIn("private", row("Previous work used private data.")["signals"])

    def test_industrial_is_not_necessarily_private(self):
        r = row("Experiments on an industrial dataset. No non-public data were provided to the tool.")
        self.assertIn("industrial", r["signals"])
        self.assertNotIn("private", r["signals"])

    def test_price_forecasting_is_not_load_forecasting(self):
        r = row("We use the Electricity Price Forecasting (EPF) benchmark.", public={"Electricity": {}})
        self.assertEqual([d["name"] for d in r["datasets"]], ["EPF"])
        self.assertEqual(r["datasets"][0]["availability"], UNKNOWN)

    def test_units_and_chart_ticks(self):
        r = row("40 60 GPU temperature. Training cost 12 GPU hours.")
        self.assertEqual(values(r, "gpu_count"), [])
        self.assertEqual(values(r, "gpu_hours"), ["12 GPU hours"])

    def test_hardware(self):
        r = row(
            "",
            "We use 4 NVIDIA A100 80GB GPUs. Training time: 4 hours. "
            "A single NVIDIA RTX 3090 GPU is used separately. Peak GPU memory usage: 12 GB.",
        )
        self.assertEqual(values(r, "gpu_count"), ["4", "1"])
        self.assertEqual(values(r, "gpu"), ["A100", "RTX3090"])
        self.assertEqual(values(r, "vram"), ["80GB"])
        self.assertIn("12 GB", values(r, "memory_used")[0])
        self.assertTrue(values(r, "training_time"))
        self.assertEqual(r["hardware"]["minimum"], UNKNOWN)

    def test_wrong_author_or_doi(self):
        cache = Mock()
        cache.get.side_effect = [
            b"<feed><entry><title>Title</title><author><name>Other Author</name></author>"
            b"<id>https://arxiv.org/abs/1234.12345</id></entry></feed>",
            b'{"title":"Title","externalIds":{"DOI":"wrong","ArXiv":"1234.12345"}}',
        ]
        self.assertFalse(
            fulltext(dict(title="Title", authors="Test Author", doi="10.1234/test"), cache)["pages"]
        )
        self.assertEqual(cache.get.call_count, 2)

    def test_cache(self):
        with tempfile.TemporaryDirectory() as d:
            url = "https://github.com/example/test"
            cache = Cache(Path(d), False)
            cache.session = MagicMock()
            response = cache.session.get.return_value.__enter__.return_value
            response.status_code = 429
            self.assertFalse(cache.get(url))
            self.assertFalse(cache.get(url))
            self.assertEqual(cache.session.get.call_count, 1)
            retry = Cache(Path(d), True)
            retry.session = cache.session
            response.status_code = 200
            response.iter_content.return_value = [b"data"]
            self.assertEqual(retry.get(url), b"data")
            self.assertEqual(Cache(Path(d), True).get(url), b"data")

    def test_export(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            export([row("")], folder)
            self.assertEqual(len(json.loads((folder / "results.json").read_bytes())), 1)
            path = folder / "results.csv"
            self.assertTrue(path.read_bytes().startswith(b"\xef\xbb\xbf"))
            with path.open(encoding="utf-8-sig") as f:
                self.assertEqual(list(csv.reader(f))[1][0], "'=example")
