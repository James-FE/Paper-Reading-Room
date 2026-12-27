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

    def test_dependencies_without_somef(self):
        from repository_text import manifest

        self.assertEqual(
            manifest(
                "# c\nnumpy>=1.2 # cpu\nfoo[bar]==1\nfoo[bar]==1\n-r other.txt\nhttps://other\nx @ https://example.org/x"
            ),
            ["foo[bar]==1", "numpy>=1.2"],
        )

    def test_model_load_failure(self):
        from static_checks import model_sources

        body = """class Demo:
    def boot(self):
        try:
            self.model = Model.from_pretrained(
                'org/release')
        except Exception:
            print('load failed. Using seasonal fallback')
    def predict(self):
        if not self.model:
            return self._fallback()
class Second:
    def load(self):
        self.model = A.from_pretrained("org/two")
"""
        rows = model_sources(body, "doc")
        self.assertEqual([x["weights"] for x in rows], ["org/release", "org/two"])
        self.assertEqual(rows[0]["fallback"], "seasonal")
        self.assertEqual(rows[1]["fallback"], UNKNOWN)
        self.assertFalse(model_sources("# A.from_pretrained('test/w')", "doc"))

    def test_inputs(self):
        from static_checks import inputs

        source = {"main.py": ("doc", "np.load('adj.npy')\npath='flow.npy'\nnp.savez(\n f'{split_name}.npz')")}
        check = inputs("D", "D/data.arrow", source, ["data/D/adj.npy", "data/D/flow_small.npy"])
        self.assertEqual(check["status"], "conversion_required")
        self.assertEqual(check["missing"], ["flow.npy"])
        self.assertEqual(check["generated"], ["{split_name}.npz"])
        self.assertEqual(inputs("D", "flow.npy", source, ["other/adj.npy"])["status"], "missing_files")
        self.assertEqual(inputs("D", "flow.npy", source, ["D/adj.npy"])["status"], "format_match")
        self.assertEqual(inputs("D", "flow.npy", {}, [])["status"], UNKNOWN)

    def test_generated_splits(self):
        from static_checks import inputs

        docs = {
            "entry": ("e", "np.savez(\n f'{split_name}.npz')"),
            "reader": ("r", "self._load_npz('val_')\npath=f'{split_name}.npz'"),
        }
        check = inputs("D", "d.arrow", docs, [])
        self.assertEqual(check["generated"], ["val_.npz"])
        self.assertFalse(check["missing"])

    def test_source_link(self):
        from static_checks import inspect_sources

        class Local:
            def available(self, url):
                return True

            def get(self, url):
                if url == "tree":
                    return json.dumps(dict(sha="a" * 40)).encode()
                return (
                    b"from exp.exp_long_term_forecasting import Runner"
                    if url.endswith("run.py")
                    else b"from exp.shared import Base"
                )

        files = ["run.py", "exp/exp_long_term_forecasting.py"]
        runs = [
            dict(dataset="D", entry="run.py", evidence={}),
            dict(dataset="D", entry="run.sh", evidence=dict(script="script", data_file="D.csv")),
        ]
        for present in (False, True):
            exp = dict(configurations=runs, notices={})
            inspect_sources(
                Local(),
                "tree",
                {"url": "https://github.com/org/project"},
                files + (["exp/shared.py"] if present else []),
                exp,
                {"D": {"source": {"type": "file listing", "snippet": "data/D.csv"}}},
                True,
            )
            self.assertEqual("missing_module" in exp["notices"], not present)
            self.assertEqual(runs[1]["inputs"]["status"], "format_match")

    def test_pipeline(self):
        from experiments import workflow

        stages = ["preprocess", "pretrain", "finetune", "train", "eval"]
        paths = ["scripts/" + p + "/ETTm2.sh" for p in stages]
        rows, _ = self.read("ETTm2.csv\n" + "\n".join("bash " + p for p in paths), paths)
        self.assertEqual([r["entry"] for r in workflow(rows, rows[1])], paths)
        self.assertEqual(len(workflow([rows[1], dict(rows[2], dataset="other")], rows[1])), 1)

    def test_archive_scope(self):
        from zipfile import ZipFile

        with tempfile.TemporaryDirectory() as root:
            d = Path(root)
            for f in [*FILES, "secret.pdf", "cache.json", "experiment.log", "experiment-metrics.json"]:
                (d / f).write_text(json.dumps({}))
            package(d)
            with ZipFile(d / "M1.8-A4.1-review.zip") as z:
                self.assertEqual(len(z.namelist()), 6)
                self.assertEqual(set(z.namelist()), set(FILES))
            (d / "summary.md").write_text("person@example.org")
            with self.assertRaises(ValueError):
                package(d)
