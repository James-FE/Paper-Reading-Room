"""Run with python -B scripts/catalog/reading/test_translate.py. No network."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import translate as t


def reply(text="中文段落。", finish="stop"):
    return {"choices": [{"finish_reason": finish, "message": {"content": text}}]}


def row(text, paper):
    return dict(text=text, paperId=paper, sectionId=paper+"/intro", paragraphId=t.sha(text)+"-1",
                body=t.sha(paper+text), source_hash=t.sha(text))


class Translation(unittest.TestCase):
    def test_health(self):
        with patch.object(t, "local", return_value={"data": [{"id": t.MODEL}]}):
            t.health()
        with patch.object(t, "local", return_value={"data": []}), self.assertRaises(ValueError):
            t.health()

    def test_invalidation(self):
        key = t.cache_key("abc")
        self.assertNotEqual(key, t.cache_key("abd"))
        self.assertNotEqual(key, t.cache_key("abc", True))
        for name, value in [("PROMPT_ID", "new"), ("TERMS", {}), ("MODEL", "other"), ("TEMP", 0)]:
            with patch.object(t, name, value):
                self.assertNotEqual(key, t.cache_key("abc"))

    def test_retry(self):
        with patch.object(t.time, "sleep"):
            for bad in [TimeoutError(), reply(""), reply(finish="length")]:
                def call(*_):
                    if isinstance(bad, Exception):
                        raise bad
                    return bad
                result = t.translate("Example.", 1, 1, call)
                self.assertTrue(result["error"])
                self.assertEqual(result["attempts"], 2)
                self.assertFalse(result["zh"])
        self.assertEqual(list(t.chunks("One. Two. Three.", 8)), ["One.", "Two.", "Three."])
        self.assertEqual(t.translate("Example.", 1, 1, lambda *_: reply())["zh"], "中文段落。")

    def test_quality(self):
        for zh in ("", "<i>研究</i>", "译文：结果。", "结果不完整", "实验显著。"):
            self.assertTrue(t.RISK.intersection(t.quality("Results in 2025.", zh)))
        self.assertIn("statistics", t.quality("p < 0.05.", "结果 p > 0.05。"))
        self.assertIn("term", t.quality("Working memory.", "长期记忆。"))

    def test_fallback(self):
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            cache = out / "cache"
            cache.mkdir()
            first, second = row("Finding 2025.", "p"), row("New.", "q")
            record = t.translate(first["text"], 1, 0, lambda *_: reply())
            t.atomic(cache / (record["cache_key"]+".json"), t.encode(record))
            t.export([first, second], out)
            events = [json.loads(line) for line in (out / "results.jsonl").read_bytes().splitlines()]
            self.assertEqual([r["status"] for r in events], ["review", "pending"])
            self.assertEqual(list((out / "translations").iterdir()), [])

    def test_resume(self):
        rows = [row("First.", "p"), row("Second.", "q"), row("First.", "r")]
        original = t.encode(rows)
        args = SimpleNamespace(paper=None, section=None, jobs=2, timeout=2, retries=0,
                               failed=False, offline=False, force=False, repair=False, preserve=False)
        def fake(text, *_args, **_kwargs):
            if text == "First.":
                time.sleep(.03)
            return real(text, 1, 0, lambda *_: reply("第一句。" if text == "First." else "第二句。"))

        real = t.translate
        with TemporaryDirectory() as tmp, patch.object(t, "translate", side_effect=fake) as calls:
            out = Path(tmp)
            with patch.object(t, "health", side_effect=OSError), self.assertRaises(OSError):
                t.run(rows, out, args)
            self.assertEqual(len(json.loads((out / "queue.json").read_bytes())), 2)
            with patch.object(t, "health"):
                t.run(rows, out, args)
                t.run(rows, out, args)
                self.assertEqual(calls.call_count, 2)
                t.export(rows, out)
                audit = [json.loads(line) for line in (out / "results.jsonl").read_bytes().splitlines()]
                self.assertEqual([r["zh"] for r in audit], ["第一句。", "第二句。", "第一句。"])
                self.assertEqual(t.encode(rows), original)
                (out / "cache" / (t.cache_key("First.")+".json")).write_bytes(b"{")
                t.run(rows, out, args)
                self.assertEqual(calls.call_count, 3)
                t.run(rows+[row("Changed.", "s")], out, args)
                self.assertEqual(calls.call_count, 4)


if __name__ == "__main__":
    unittest.main()
