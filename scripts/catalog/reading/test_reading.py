import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import build
from affiliations import associate, project, raw_index, same_name, flag_uncertain
from chapters import assess, heading, pdf_sections, section, xml_sections, join_notes, contamination
from download import plan

PID = "example:3"
NAME = "Eli Test"


def fixture(*versions, names=(NAME,)):
    row = dict(
        id=PID, title="Example", url="https://example.org", byline=list(names), records=[], local_pdf=None
    )
    index = {}
    for i, (author, ids) in enumerate(versions):
        work = f"https://openalex.org/W{i}"
        orgs = [dict(id="I" + str(n), name=f"Campus {n}", country="DE") for n in ids]
        index[work] = [
            dict(raw_author_name=name, author=dict(id=author), institutions=orgs, raw_affiliation_strings=[])
            for name in names
        ]
        row["records"].append(
            dict(
                work=work,
                scope=["paper", "event", "preprint"][i],
                year=2026,
                similarity=1,
                authors=[dict(matched=True, name=name, author=author, institutions=orgs) for name in names],
            )
        )
    return row, index


class Authors(unittest.TestCase):
    def match(self, *versions):
        r, raw = fixture(*versions)
        return associate(r, [NAME], raw)["people"][0]

    def test_multi_and_fill(self):
        p = self.match(("A1", []), ("A2", [1, 2, 2]), ("A2", [1]))
        self.assertTrue(p["supplemented"])
        self.assertEqual(p["selected"]["grade"], "B")
        self.assertEqual(set(p["selected"]["orgs"]), {"I1", "I2"})
        self.assertEqual(p["flags"], ["profile", "overlap"])
        self.assertIsNone(p["profile"])
        self.assertEqual(self.match(("A1", []))["selected"]["orgs"], {})

    def test_disjoint_and_priority(self):
        p = self.match(("A1", [1]), ("A1", [2]))
        self.assertEqual(p["selected"]["grade"], "A")
        self.assertEqual(len(p["evidence"]), 2)
        self.assertEqual(project({"people": [p]}, {})[0]["ids"], [])
        self.assertIsNone(p["profile"])

    def test_name_collisions(self):
        self.assertTrue(same_name("Eli P. Test", "Test, Eli Paul"))
        self.assertFalse(same_name("Eli B Test", "Eli C Test"))
        r, raw = fixture(("A1", [2]))
        self.assertFalse(project(associate(r, [NAME, NAME], raw), {}))
        raw[r["records"][0]["work"]] *= 2
        self.assertTrue(associate(r, [NAME], raw)["review"])
        self.assertNotEqual(self.match(("A1", [1]))["profile"], self.match(("A2", [1]))["profile"])

    def test_disambiguation_uses_individual_spans(self):
        def row(name, *regions):
            orgs = [dict(id=str(i), country_code=c, display_name=n) for i, (n, c) in enumerate(regions)]
            return dict(
                institutions=orgs,
                affiliations=[dict(raw_affiliation_string=name, institution_ids=[o["id"] for o in orgs])],
            )

        cases = [
            row("CampusA", ("Campus A", "BD")),
            row("Campus A", ("Campus A", "CN")),
            row("Institute", ("Institute A", "VN"), ("Institute B", "CN")),
            row("Campus C / Campus D", ("Campus C", "US"), ("Campus D", "GB")),
        ]
        flag_uncertain(dict(work=cases))
        self.assertEqual([bool(x.get("blocked")) for x in cases], [True, True, True, False])
        one = row("XYZ", ("Example College", "SG"))
        flag_uncertain(dict(work=[one]))
        self.assertEqual(one["blocked"], ["0"])

    def test_partial_pending_does_not_hide_other_organization(self):
        r, raw = fixture(("A1", [1, 2]))
        entry = next(iter(raw.values()))[0]
        entry["affiliations"] = [
            dict(raw_affiliation_string="ABC", institution_ids=["I1"]),
            dict(raw_affiliation_string="Campus 2", institution_ids=["I2"]),
        ]
        flag_uncertain(raw)
        result = associate(r, [NAME], raw)
        view = project(result, {})[0]
        self.assertEqual(view["ids"], ["I2"])
        self.assertIn("pending", view["flags"])
        self.assertEqual(result["people"][0]["selected"]["pending"][0]["text"], "ABC")

    def test_event_credit(self):
        r, raw = fixture(("A1", [2]))
        with TemporaryDirectory() as d:
            k = next(iter(raw))
            data = dict(
                results=[
                    dict(id=k, authorships=raw[k] + [dict(raw_author_name="Cognitive Science Society 2026")])
                ]
            )
            (Path(d) / "event1.json").write_text(json.dumps(data))
            self.assertEqual(raw_index(Path(d), [r]), raw)


class Chapters(unittest.TestCase):
    def test_tei_footnotes(self):
        for credit in [
            "Corresponding author",
            "Corresponding authors",
            "Equal contribution",
            "These authors contributed equally",
        ]:
            xml = f"<TEI><body><div><head>Introduction</head><p><s>Models (2024) * {credit}.</s></p><p><s>jointly learn.</s></p></div></body></TEI>"
            self.assertEqual(next(xml_sections(xml.encode()))[1], ["Models (2024) jointly learn."])
            self.assertIn("author note", contamination([credit + "."]))
        self.assertIn("author note", contamination(["† Corresponding author: Name"]))
        self.assertIn("author note", contamination(["‡"]))
        text = [
            "We studied corresponding authors and equal contribution practices.",
            "These authors contributed equally to the debate.",
        ]
        self.assertEqual(join_notes(text), text)
        self.assertFalse(contamination(text))
        self.assertEqual(
            join_notes(["This sentence ends. * Corresponding author.", "New paragraph."]),
            ["This sentence ends. * Corresponding author.", "New paragraph."],
        )
        self.assertEqual(
            join_notes(["We link across", "Code for testing is available at: github.com/a/b.", "sentences."]),
            ["We link across sentences."],
        )

    def test_page_end_note(self):
        pages = [
            "Introduction\nModels en-\n1The study was approved by an ethics committee.",
            "courage modest claims.\nMethods",
        ]
        self.assertEqual(next(pdf_sections(pages))[1], ["Models encourage modest claims."])

    def test_caption_and_reference(self):
        for label in ["Figure 1 |", "Figure 1.", "Figure 1 —", "Fig. 2:", "Table 1 |"]:
            self.assertIn("caption", contamination([label + " Caption text."]))
        self.assertIn("caption", contamination(["Missing continuation Figure 1 | Caption text."]))
        self.assertEqual(
            contamination(
                ["As shown in Table 1, this follows Figure 1. We continue.", "Figure 1 illustrates our setup."]
            ),
            [],
        )
        self.assertIn("broken citations", contamination(["2009Doe et al."]))

    def test_tei(self):
        data = b"""<TEI xmlns="urn:tei"><text><body>
          <div><head>Introduction and Background</head><p>In <ref>[1]</ref> x<hi rend="sup">2</hi> <formula/> <note>note</note></p>
          <div><head>Sample</head><list><item>One</item></list></div></div>
          <div><head>Discussion</head><p>Other.</p></div>
          <div><head>Discussion and Conclusions</head><p>Last.</p></div>
          </body></text></TEI>"""
        start, end = list(xml_sections(data))
        self.assertIn("[1] x^(2) [formula] [footnote]", start[1][0])
        self.assertEqual(start[1][1:], ["Sample", "• One"])
        self.assertEqual(end[0], "Discussion and Conclusions")
        self.assertEqual(heading(end[0]), "conclusion")
        self.assertIsNone(heading("Discussion"))
        with self.assertRaises(ValueError):
            list(xml_sections(b"<!DOCTYPE TEI>" + data))

    def test_pdf(self):
        para = "Our study tested this hypothesis with a range of methods. " * 14
        self.assertFalse(list(pdf_sections(["Abstract\n" + para])))
        for tail, status in [("\n2 Methods", "ready"), ("", "review"), ("\nReferences", "review")]:
            item = section(PID, {}, next(pdf_sections(["1 Introduction\n" + para + tail])))
            self.assertEqual(item["status"], status)
            self.assertIsNone(item["paragraphs"][0]["zh"])
        self.assertEqual(assess("Introduction", [para, para], True)[0], "review")
        self.assertEqual(assess("Introduction", ["X ∑ " + para.strip()], True)[0], "preview")

    def test_license_and_versions(self):
        url = "https://example.org"
        loc = dict(url=url, license="cc-by", pdf="https://example.org/file")

        def version(locations):
            return build.locate(dict(url=url), dict(locations=locations, work="work"))

        self.assertEqual(version([loc])[0], "conference")
        pre = dict(loc, url="other", pdf="https://arxiv.org/pdf/1234.45678")
        self.assertEqual(version([pre])[0], "preprint")
        self.assertIsNone(version([pre, loc])[2])
        with TemporaryDirectory() as d:
            path = Path(d)
            (path / "bodies").mkdir()
            source = dict(work=None, url=url, version="preprint", license=None)
            s = section(
                PID,
                source,
                ("Conclusion and Future Work", ["Results remain uncertain. " * 21 + "End."], "PDF", True),
            )
            record = dict(id=PID, people=[], sections=[s])
            meta = build.prepare(record, {}, path)
            self.assertEqual(meta["sections"][0]["reason"], "license")
            source["license"] = "cc-by"
            meta = build.prepare(record, {}, path)
            self.assertIn("hash", meta["sections"][0])
            self.assertNotIn("Results remain", str(meta))

    def test_resume(self):
        r, raw = fixture(("A1", [2]))
        p = dict(paperId=PID, t=r["title"], a=NAME, url=r["url"], b="abstract")
        r["records"][0]["content"] = dict(grobid_xml=True)
        self.assertEqual(len(plan([r], [dict(paperId=PID, status="missing")], {PID})), 1)
        with (
            TemporaryDirectory() as d,
            patch.object(build, "catalog", return_value=[p]),
            patch.object(build, "raw_index", return_value=raw),
            patch.object(build, "download", side_effect=AssertionError),
            patch.dict(os.environ, PAPER_TOOLKIT_HOME=d),
        ):
            (Path(d) / "results.json").write_text(json.dumps([r]))
            args = SimpleNamespace(
                collection="demo-2026",
                source=Path(d),
                output=Path(d) / "new",
                paper=None,
                download=False,
                retry=False,
            )
            with (
                patch.object(build, "ROOT", Path(d) / "repo"),
                patch.object(build, "associate", wraps=associate) as fn,
            ):
                build.run(args)
                index = args.output / "reading-index.js"
                initial = index.read_bytes()
                build.run(args)
                self.assertEqual(fn.call_count, 1)
                args.paper = PID
                build.run(args)
                self.assertEqual(fn.call_count, 2)
                self.assertEqual(initial, index.read_bytes())
