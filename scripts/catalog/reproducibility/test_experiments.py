import json
import tempfile
import unittest
from pathlib import Path

from collect import DATA, UNKNOWN
from experiments import collect_experiments, costs, warnings
from report import FILES, package
from repository_text import requirements


class Experiments(unittest.TestCase):
    def read(self, text, paths):
        code = {"entries": {}, "evidence": {}}
        used = {}
        result = collect_experiments(
            text,
            "https://example.org",
            paths,
            DATA,
            used,
            {"ETTm2": {"download": "https://example.org/data"}},
            code,
            {"pages": []},
        )
        return result["configurations"], used

    def test_scattered_evidence(self):
        text = "data/ETTm2.csv\nbash scripts/finetune/ETTm2.sh"
        rows, used = self.read(text, ["scripts/finetune/ETTm2.sh"])
        self.assertEqual(used["ETTm2"]["availability"], "public_verified")
        self.assertEqual(rows[0]["entry"], "scripts/finetune/ETTm2.sh")
        self.assertIn(rows[0]["command"], text)
        self.assertEqual(self.read(text, [])[0], [])
        self.assertEqual(self.read("bash scripts/finetune/ETTm2.sh", ["scripts/finetune/ETTm2.sh"])[0], [])

    def test_multiline(self):
        cmd = "python run.py \\\n --is_training 1 \\\n --data ETTm2 \\\n --pred_len 48"
        rows, _ = self.read(cmd, ["run.py"])
        self.assertEqual((rows[0]["command"], rows[0]["horizon"]), (cmd, "48"))
        self.assertFalse(self.read(cmd + " && other", ["run.py"])[0])

    def test_costs_keep_phase_and_comparisons_unknown(self):
        rows = costs(
            [
                "For 48-step forecasting on the AA dataset, Example uses only 2.1GB of GPU memory with training (41s/epoch).",
                "On the XY dataset (96-step). Its GPU mem-\nory (12.8GiB) is lower with training time (200s vs 130s/epoch).",
            ],
            "doc",
        )
        self.assertEqual([(x["dataset"], x["memory"]) for x in rows], [("AA", "2.1GB"), ("XY", "12.8GiB")])
        self.assertEqual(rows[0]["epoch_time"], "41s/epoch")
        self.assertEqual(rows[1]["epoch_time"], UNKNOWN)
        self.assertEqual(rows[1]["phase"], UNKNOWN)
        self.assertFalse(costs(["Baseline GPU memory (12GB)"], "doc"))

    def test_author_notice(self):
        notes = warnings(
            "Set BASE_MODEL_PATH to a pretrained checkpoint.\nBy default, select best rate on test split.\nRATE_POLICY=val_auto bash run.sh",
            "url",
        )
        self.assertEqual(set(notes), {"checkpoint", "test_selection", "validation_option"})
        self.assertFalse(warnings("Evaluate predictions on test set.", "url"))

    def test_somef_requires_manifest_evidence(self):
        data = {
            "requirements": [{"result": {"value": v}} for v in ["numpy==1.1", "other", "https://example.org"]]
        }
        self.assertEqual(requirements(data, "numpy==1.1\nhttps://example.org"), ["numpy==1.1"])

    def test_archive_scope(self):
        from zipfile import ZipFile

        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            for f in [*FILES, "secret.pdf", "cache.json"]:
                (d / f).write_text(json.dumps({}))
            package(d)
            with ZipFile(d / "M1.8-A3-review.zip") as z:
                self.assertEqual(len(z.namelist()), 8)
                self.assertEqual(set(z.namelist()), set(FILES))
            (d / "validation.csv").write_text("person@example.org")
            with self.assertRaises(ValueError):
                package(d)
