import unittest
from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path

from cogsci import matches, links, official_items, repositories, osf_projects
from survey import survey, project_facts

PAPER = dict(
    paperId="escholarship:abcd0123",
    url="https://escholarship.org/uc/item/abcd0123",
    t="An example: test.",
    a="Jane Doe; J. Roe",
    b="Our code: https://github.com/team/study",
)


def docs(text):
    return [(PAPER["url"], 0, text)]


class SurveyTests(unittest.TestCase):
    def test_no_doi_and_reversed_names(self):
        self.assertTrue(matches(PAPER, "An example test", ["Doe, Jane"]))
        self.assertFalse(matches(PAPER, PAPER["t"], ["Smith, Jane"]))
        self.assertFalse(matches(PAPER, "Different", ["Jane Doe"]))

    def test_offline_even_with_missing_records(self):
        with TemporaryDirectory() as tmp, patch("requests.Session.send", side_effect=AssertionError):
            path = Path(tmp)
            self.assertFalse(official_items([PAPER], path, True))
            result = repositories([PAPER], path, True)[PAPER["paperId"]]
            self.assertEqual(project_facts(result), ({}, {}))
            osf_projects([dict(PAPER, b="Our data: https://osf.io/abcde")], path, True)

    def test_authorship_and_scope(self):
        for context in ["Based on implementation at ", "Prior code: ", "Our code is not available at "]:
            self.assertEqual(list(links(docs(context + "https://github.com/team/project"))), [])
        claim = next(links(docs(PAPER["b"] + "/tree/v3/demos/ trial more text")))
        self.assertEqual(claim["subdir"], "demos/trial")
        project = dict(link=claim["url"], claim=claim, files=["demos/trial/run.py"])
        self.assertTrue(project_facts(project)[0]["code"].endswith("/tree/v3/demos/trial"))
        self.assertFalse(project_facts(dict(project, code={"attribution": "第三方复现"}))[0])

    def test_affirmative_files_only(self):
        claim = next(links(docs(PAPER["b"])))
        project = dict(link=claim["url"], claim=claim, files=["analysis.ipynb", "data/exp1_placeholder.csv"])

        def study():
            return survey(PAPER, docs("We evaluated on MNIST."), [project], {})["facts"]

        self.assertEqual(study()["data"], [["MNIST", None]])
        self.assertNotIn("priority", study())
        project["files"] += ["data/exp1.csv", "stimuli/task.jpg"]
        self.assertTrue(study()["priority"])
        self.assertIn("materialLink", study())
        project["readme"] = "Access is available upon request"
        self.assertIn("barrier", study())
        self.assertNotIn("priority", study())

    def test_qualify_clues(self):
        f = survey(PAPER, docs("Participants rated stimuli. Questionnaire."), [], {})["facts"]
        self.assertTrue(f["recruit"])
        for field in ["compute", "materialLink", "barrier", "code"]:
            self.assertNotIn(field, f)
        f = survey(
            PAPER, docs("Simulated participants rated the LLM via OpenAI API on NVIDIA A100 GPU."), [], {}
        )["facts"]
        self.assertNotIn("recruit", f)
        self.assertIn("OpenAI API", f["needs"])
        self.assertEqual(f["compute"], ["GPU · NVIDIA A100"])
