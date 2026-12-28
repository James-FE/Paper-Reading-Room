"""Offline builder. Only the reviewed, text-free map is intended for the repository."""

import argparse
import json
import os
import re
import sys
from datetime import date
from pathlib import Path
from xml.etree import ElementTree as ET

from affiliations import associate, project, raw_index, norm
from chapters import digest, section, pdf_sections, xml_sections
from download import download, atomic, work_id

ROOT = Path(__file__).resolve().parents[3]


def encode(o):
    return json.dumps(o, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode()


def read(path):
    return json.loads(path.read_bytes())


def locate(r, record):
    """Use a license only for the matching copy, never a different location of a merged Work."""
    files = {loc["pdf"] for loc in record["locations"] if loc.get("pdf")}
    options = []
    for loc in record["locations"]:
        if not loc.get("pdf"):
            continue
        if loc["url"] == r["url"]:
            options.append(("conference", loc["url"], loc["license"]))
        elif re.fullmatch(r"https://arxiv\.org/pdf/\d{4}\.\d{4,5}(v\d+)?", loc["pdf"]):
            options.append(("preprint", loc["pdf"], loc["license"]))
    if len(files) == 1 and len(options) == 1:
        return options[0]
    return ("unspecified", record["work"], None)


def validate_xml(data, r):
    body = ET.fromstring(data)
    title = norm(" ".join(n.text or "" for n in body.findall(".//{*}titleStmt/{*}title")))
    abstract = norm(" ".join("".join(n.itertext()) for n in body.findall(".//{*}abstract")))
    return (len(title) >= 24 and norm(r["title"]).startswith(title[:60])) or (
        len(abstract) > 90 and abstract[:90] in norm(r["abstract"])
    )


def local_sources(r, source, prior, folder):
    url = r["local_pdf"]
    if url:
        path = prior / "cache" / (r["id"].split(":")[-1] + ".json")
        pdf = prior / "cache/arxiv" / (digest(url.encode()) + ".pdf")
        if path.exists() and re.fullmatch(r"https://arxiv\.org/pdf/\d{4}\.\d{4,5}v\d+", url):
            cache = read(path)
            if cache["url"] != url:
                raise ValueError("cache identity")
            buf = pdf.read_bytes() if pdf.exists() else b""
            license_url = re.search(rb"/License\s*\((https?://[A-Za-z0-9./-]+)\)", buf)
            license_url = license_url[1].decode().replace("http://", "https://") if license_url else None
            aid = url.split("/")[-1]
            work = next(
                (
                    work_id(x)
                    for x in r["records"]
                    if any(
                        (loc["pdf"] or "").removeprefix("https://arxiv.org/pdf/") in (aid, aid.split("v")[0])
                        for loc in x["locations"]
                    )
                ),
                None,
            )
            info = dict(
                url=url,
                version="preprint",
                license=license_url,
                arxiv=aid,
                work=work,
                fileHash=digest(buf or path.read_bytes()),
                method="cached PDF",
            )
            yield info, buf, cache["pages"]
    for x in r["records"]:
        wid = work_id(x)
        path = next((d / (wid + ".xml") for d in [source, folder] if (d / (wid + ".xml")).exists()), None)
        if not path:
            continue
        data = path.read_bytes()
        version, url, license_name = locate(r, x)
        yield (
            dict(url=url, version=version, license=license_name, work=wid, method="TEI", fileHash=digest(data)),
            data,
            None,
        )


def extract(r, src, buf, pages, folder):
    if pages is None:
        if b"<!DOCTYPE" in buf or not validate_xml(buf, r):
            raise ValueError("XML identity")
        parts = xml_sections(buf)
    else:
        if buf and (folder / "parser").exists():
            from layout import parse

            pages = parse(buf, folder, src["fileHash"])
            src["method"] = "PDF layout"
        parts = pdf_sections(pages)
    return [section(r["id"], src, p) for p in parts]


def licensed(src):
    return src["version"] in ("conference", "preprint") and src["license"] in (
        "cc-by",
        "https://creativecommons.org/licenses/by/4.0/",
    )


def prepare(rec, orgs, folder):
    authors = project(rec, orgs)
    entry = {}
    if authors:
        entry["authors"] = authors
    for kind in ("intro", "conclusion"):
        options = [s for s in rec["sections"] if s["kind"] == kind]
        if not options:
            continue

        def rank(s):
            return (
                s["status"] != "ready",
                s["status"] == "review",
                not licensed(s["source"]),
                s["source"]["version"] != "conference",
            )

        s = min(options, key=rank)
        src = s["source"]
        meta = dict(
            kind=kind,
            title=s["title"],
            url=src["url"],
            version=src["version"],
            work=src["work"],
            locator=s["locator"],
        )
        if s["status"] == "ready" and licensed(src):
            payload = encode(
                dict(
                    paperId=rec["id"],
                    id=s["id"],
                    fingerprint=s["fingerprint"],
                    paragraphs=[p["en"] for p in s["paragraphs"]],
                )
            )
            meta["hash"] = digest(payload)
            meta["license"] = src["license"]
            atomic(folder / "bodies" / (meta["hash"] + ".json"), payload)
        else:
            meta["reason"] = "quality" if s["status"] != "ready" else "license"
        entry.setdefault("sections", []).append(meta)
    return entry


def catalog(collection):
    return sum((read(p) for p in sorted((ROOT / "catalog" / collection).glob("papers-*.json"))), [])


def run(args):
    home = Path(os.getenv("PAPER_TOOLKIT_HOME") or Path.home() / "Paper-Toolkit")
    source = args.source or home / "reports/M1.9-C"
    folder = (args.output or home / "reports/M1.9-C-dev").resolve()
    prior = home / "reproducibility" / args.collection
    if not re.fullmatch("[a-z0-9-]+-[0-9]{4}", args.collection):
        raise ValueError("collection")
    if folder == source.resolve() or folder.is_relative_to(ROOT):
        raise ValueError("use separate private output")
    for part in ["records", "bodies"]:
        (folder / part).mkdir(parents=True, exist_ok=True)
    rows = read(source / "results.json")
    papers = catalog(args.collection)

    def key(p):
        return p.get("paperId") or p["d"]

    lookup = {key(p): p for p in papers}
    if len(rows) != len(papers) or set(lookup) != {r["id"] for r in rows}:
        raise ValueError("scope mismatch")
    if args.paper and args.paper not in lookup:
        raise ValueError("unknown paper")
    if args.download:
        if args.collection != "cogsci-2026" or args.output or args.paper:
            raise ValueError("pilot only")
        priority = {x["paperId"] for x in read(prior / "results.json") if x["facts"].get("priority")}
        download(rows, read(source / "preprints74.json"), priority, source, folder, args.retry)
    sys.path.insert(0, str(folder / "parser"))
    index = raw_index(source, rows)
    revision = digest(
        b"".join(
            p.read_bytes() for p in sorted(Path(__file__).parent.glob("*.py")) if not p.name.startswith("test_")
        )
    )
    orgs = {}
    data = {}
    processed = 0
    errors = []
    for r in rows:
        pid = r["id"]
        p = lookup[pid]
        if r["title"] != p["t"] or r["url"] != p["url"]:
            raise ValueError("catalog identity")
        r = dict(r, abstract=p["b"], year=int(args.collection.split("-")[-1]))
        byline = [x.strip() for x in p["a"].split(";")]
        dest = folder / "records" / (digest(pid.encode()) + ".json")
        old = read(dest) if dest.exists() else {}
        sources = list(local_sources(r, source, prior, folder))
        fingerprint = digest(
            encode(
                [
                    revision,
                    byline,
                    r,
                    [index[x["work"]] for x in r["records"]],
                    [[s[0], digest(encode(s[2]))] for s in sources],
                    (folder / "parser").exists(),
                ]
            )
        )
        if args.paper and args.paper != pid and old.get("input") != fingerprint:
            raise ValueError("other inputs changed, run full offline rebuild")
        if (
            args.paper == pid
            or old.get("input") != fingerprint
            or (args.retry and old.get("errors") and not args.paper)
        ):
            rec = dict(
                id=pid,
                input=fingerprint,
                extracted=str(date.today()),
                sections=[],
                errors=[],
                **associate(r, byline, index),
            )
            for src, buf, pages in sources:
                try:
                    rec["sections"].extend(extract(r, src, buf, pages, folder))
                except (ValueError, RuntimeError, ET.ParseError, OSError) as e:
                    rec["errors"].append({"method": src["method"], "error": type(e).__name__})
            atomic(dest, encode(rec))
            processed += 1
        else:
            rec = old
        if rec["errors"]:
            errors.append(pid)
        entry = prepare(rec, orgs, folder)
        if entry:
            data[pid] = entry
    aliases = {}
    for authors in index.values():
        for a in authors:
            if len(a["institutions"]) != 1 or a.get("blocked"):
                continue
            iid = a["institutions"][0]["id"].split("/")[-1]
            for alias in a["raw_affiliation_strings"]:
                if re.fullmatch("[A-Z]{3,8}", alias):
                    aliases.setdefault(alias, set()).add(iid)
    for alias, values in sorted(aliases.items()):
        if len(values) == 1 and (iid := next(iter(values))) in orgs:
            orgs[iid] = [*orgs[iid], alias]
    signature = digest(encode([[key(p), p["a"]] for p in papers]))
    lines = [
        b"export default {",
        b'"collection":' + encode(args.collection) + b",",
        b'"signature":' + encode(signature) + b",",
        b'"orgs":' + encode(orgs) + b",",
        b'"papers":{',
    ]
    lines.append(b",\n".join(encode(k) + b":" + encode(v) for k, v in sorted(data.items())))
    lines.append(b"}}\n")
    atomic(folder / "reading-index.js", b"\n".join(lines))
    print(
        "papers",
        len(rows),
        "processed",
        processed,
        "institutions",
        len(orgs),
        "errors",
        len(errors),
        "bodies",
        sum(bool(s.get("hash")) for p in data.values() for s in p.get("sections", [])),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--collection", default="cogsci-2026")
    parser.add_argument("--paper")
    parser.add_argument("--retry", action="store_true")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--download", action="store_true")
    mode.add_argument("--offline", action="store_true")
    run(parser.parse_args())
