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
    def test_alternate_pdf(self):
        from sources import supplement

        cache = Mock()
        cache.log = {}
        cache.get.side_effect = [
            json.dumps(
                {
                    "title": "New Title",
                    "externalIds": {"DOI": "10.1234/test"},
                    "openAccessPdf": {"url": "https://openreview.net/pdf?id=test"},
                }
            ).encode(),
            b"%PDF",
        ]
        r = supplement(
            dict(doi="10.1234/test", title="New Title"),
            dict(status="no verified match"),
            cache,
            lambda raw: ["New Title"],
        )
        self.assertEqual(r["status"], "ok")
        self.assertEqual(r["version"], "version unknown")

    def test_repository_scope(self):
        r = row(
            "The core implementation of our method is publicly available at: https://github.com/example/repo.",
            paths=[
                "algorithm/Other/train_other.py",
                "tools/train_model_latest.py",
                "tools/train_model_light.py",
            ],
        )
        self.assertEqual(len(r["code"]["entries"]["training"]), 2)
        self.assertEqual(
            row(LINK, paths=["run.py"], readme="Unofficial implementation. Training python run.py")["code"][
                "attribution"
            ],
            "第三方复现",
        )

    def test_memory_and_unknown(self):
        r = row(
            LINK,
            "We use the ETTh1 dataset. Training memory: 6 GiB, inference memory: 420 MB.",
            ["train.py"],
            readme="Training python train.py",
            public={"ETTh1": {}},
        )
        self.assertEqual(r["grade"], "A")
        self.assertEqual(r["dimensions"]["compute"], UNKNOWN)
        self.assertTrue(values(r, "training_memory"))
        self.assertTrue(values(r, "inference_memory"))
        self.assertFalse(values(r, "minimum"))
        self.assertFalse(row("Pangu-Weather is a baseline in our experiments.")["datasets"])

    def test_access_scope(self):
        r = row("We use the private ETTh1 dataset.", public={"ETTh1": {}})
        self.assertEqual(r["datasets"][0]["availability"], "private")
        self.assertFalse(r["public_experiments"])
        self.assertNotIn(
            "application",
            row("Checkpoint files for models trained on the data are available upon request.")["signals"],
        )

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
            readme="Training python src/train.py",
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

    def test_partial_and_single(self):
        r = row(
            LINK,
            "We use ETTh1 and KnowAir datasets. We also use a private dataset for evaluation. NVIDIA A800 80GB.",
            ["train.py"],
            readme="Training python train.py",
            public={"ETTh1": {}},
        )
        self.assertEqual(r["grade"], "A")
        self.assertEqual(r["main_public"], UNKNOWN)
        self.assertEqual(values(r, "minimum"), [])
        r = row(LINK, "We only use the ETTh1 dataset. Minimum VRAM: 4GB.", ["train.py"], public={"ETTh1": {}})
        self.assertEqual(r["dimensions"]["compute"], "有低资源证据")
        self.assertEqual(r["main_public"], "yes")

    def test_file_alone_cannot_qualify(self):
        r = row(LINK, "We use the ETTh1 dataset.", ["train.py"], public={"ETTh1": {}})
        self.assertEqual(r["grade"], "B")

    def test_table(self):
        r = row(
            LINK,
            "Inference speed. Model Params (M) Model Mem. (MiB) All Mem. (MiB) Speed (ms/iter) repo0.123 0.30055.022 0.334 OTHER 6.660 25.408 36.030 7.202",
            ["train.py"],
        )
        self.assertEqual(values(r, "inference_memory"), ["55.022 MiB"])
        self.assertFalse(values(r, "training_memory"))

    def test_reverse_and_commands(self):
        r = row(
            LINK,
            paths=["main.py"],
            readme="10.1234/test python main.py --is_training 1 python main.py --is_training 0",
        )
        self.assertEqual(r["code"]["attribution"], "官方双向确认")
        self.assertEqual(r["code"]["evaluation"], "yes")
        self.assertEqual(r["code"]["training"], "yes")
        self.assertEqual(row(LINK, paths=["clean.py"])["code"]["status"], "官方仓库可访问，代码待核")
        self.assertEqual(row(LINK, paths=["test.csv", "clean.py"])["code"]["attribution"], "仅数据集仓库")

    def test_aliases(self):
        r = row("We use benchmark datasets ETT-h1, PEMS-03, ECL.")
        self.assertEqual({d["name"] for d in r["datasets"]}, {"ETTh1", "PEMS03", "Electricity"})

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

    def test_dependency_discovery_without_parsing(self):
        for path in (
            "pyproject.toml",
            "environment.yml",
            "environment.yaml",
            "src/requirements.txt",
            "src/setup.py",
            "a/b/Pipfile",
        ):
            with self.subTest(path=path):
                r = row(LINK, paths=[path, "setupXpy"])
                self.assertEqual(r["code"]["dependencies"], {"status": "yes", "paths": [path]})
                self.assertEqual(r["code"]["evidence"]["dependencies"]["snippet"], path)
                from collect import spreadsheet

                rec = spreadsheet(r)
                self.assertEqual(rec["依赖文件状态"], "已发现")
                self.assertEqual(rec["依赖文件路径"], path)
                self.assertEqual(rec["已提取依赖数量"], UNKNOWN)

    def test_dependency_export(self):
        from collect import spreadsheet

        p = dict(doi="10.1234/test", title="Test", abstract=LINK, zh="测试")
        repo = ("", "", {"url": "https://example.org/requirements.txt", "packages": ["a", "b"]})
        r = analyze(
            p,
            dict(pages=[], status=UNKNOWN),
            b"",
            {},
            "2026-01-01",
            (["requirements.txt", "sub/requirements-dev.txt"], "tree"),
            repository=repo,
        )
        self.assertEqual(r["code"]["dependencies"]["packages"], ["a", "b"])
        data = spreadsheet(r)
        self.assertEqual(data["已提取依赖数量"], 2)
        self.assertEqual(data["依赖文件路径"], "requirements.txt | sub/requirements-dev.txt")
        self.assertNotIn("依赖文件", data)
        self.assertTrue(all(isinstance(v, (str, int, float)) for v in data.values()))
        self.assertEqual(spreadsheet(row(""))["依赖文件状态"], UNKNOWN)

    def test_runtime_location(self):
        from collect import runtime_home
        from unittest.mock import patch
        import os

        with patch.dict(os.environ, {"PAPER_TOOLKIT_HOME": ""}):
            self.assertEqual(runtime_home(), (Path.home() / "Paper-Toolkit").resolve())
        with patch.dict(os.environ, {"PAPER_TOOLKIT_HOME": str(Path.home() / "other")}):
            self.assertEqual(runtime_home(), (Path.home() / "other").resolve())
        with patch.dict(os.environ, {"PAPER_TOOLKIT_HOME": "relative"}):
            with self.assertRaises(ValueError):
                runtime_home()

    def test_csv_rejects_nested_cells(self):
        from report import save_csv

        with tempfile.TemporaryDirectory() as folder:
            for value in ({"status": "yes"}, ["req.txt"]):
                with self.assertRaises(TypeError):
                    save_csv(Path(folder) / "out.csv", [dict(field=value)], ["field"])

    def test_export(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            export([row("")], folder)
            self.assertEqual(len(json.loads((folder / "results.json").read_bytes())), 1)
            path = folder / "results.csv"
            self.assertTrue(path.read_bytes().startswith(b"\xef\xbb\xbf"))
            with path.open(encoding="utf-8-sig") as f:
                self.assertEqual(list(csv.reader(f))[1][0], "'=example")
