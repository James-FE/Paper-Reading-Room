"""Local evidence survey. No DOI required. Only derived facts leave the research directory."""

import argparse
import hashlib
import json
import re
import subprocess
from urllib.parse import unquote, urlencode
from datetime import date
from xml.etree import ElementTree

from collect import ROOT, Cache, norm, parse_pdf, runtime_home, save


def catalog():
    js = """
    import {loadCatalog} from './scripts/catalog/load.mjs'
    const c=loadCatalog().collections.find(x=>x.collectionId==='cogsci-2026')
    console.log(JSON.stringify(c.papers.map(({paperId,url,t,a,b})=>({paperId,url,t,a,b}))))
    """
    items = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", js], cwd=ROOT))
    if len(items) != 390 or len({p["paperId"] for p in items}) != 390:
        raise ValueError("Unexpected survey scope")
    for p in items:
        if not re.fullmatch(r"escholarship:[a-z0-9]{8}", p["paperId"]) or not p["url"].endswith(
            "/" + p["paperId"][-8:]
        ):
            raise ValueError("Unexpected eScholarship ID")
    return items


def matches(p, title, authors):
    def author(a):
        name = " ".join(reversed(a.split(",", 1)))
        return norm(re.sub(r"\b[A-Z]\.\s+", "", name))

    by = {author(a) for a in p["a"].split(";")}
    return norm(p["t"]) == norm(title) and any(author(a) in by and len(author(a)) >= 5 for a in authors)


def preprints(items, out):
    cache = Cache(out / "cache/arxiv", False)
    for i in range(0, len(items), 6):
        batch = items[i : i + 6]
        query = " OR ".join('ti:"' + " ".join(re.findall("[a-zA-Z0-9]+", p["t"])[:7]) + '"' for p in batch)
        url = "https://export.arxiv.org/api/query?" + urlencode(dict(search_query=query, max_results=30))
        data = cache.get(url)
        if not data:
            if cache.blocked:
                break
            continue
        try:
            entries = ElementTree.fromstring(data).findall("{*}entry")
        except ElementTree.ParseError:
            continue
        for p in batch:
            path = out / "cache" / (p["paperId"][-8:] + ".json")
            if path.exists():
                continue
            for e in entries:
                if not matches(
                    p, e.findtext("{*}title", ""), [a.text or "" for a in e.findall("{*}author/{*}name")]
                ):
                    continue
                key = e.findtext("{*}id", "").split("/")[-1]
                if not re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", key):
                    continue
                pdf = "https://arxiv.org/pdf/" + key
                raw = cache.get(pdf, True)
                if not raw:
                    continue
                try:
                    pages = parse_pdf(raw)
                except (ValueError, subprocess.SubprocessError):
                    continue
                if pages and norm(p["t"]) in norm(pages[0]):
                    save(path, dict(url=pdf, version="preprint", pages=pages, match=url))
                    break
        if i % 60 == 0:
            print("arXiv", i + len(batch), len(list((out / "cache").glob("*.json"))), flush=True)


def official_items(items, out, offline=False):
    import time

    cache = Cache(out / "cache/official", False)
    result = {}
    for i in range(0, len(items), 30):
        batch = items[i : i + 30]
        fields = "title permalink authors{nodes{name}} contentLink externalLinks suppFiles{file downloadLink}"
        query = (
            "{"
            + " ".join(
                "p" + p["paperId"][-8:] + ':item(id:"ark:/13030/qt' + p["paperId"][-8:] + '"){' + fields + "}"
                for p in batch
            )
            + "}"
        )
        url = "https://escholarship.org/graphql?" + urlencode({"query": query})
        if offline and not cache.available(url):
            continue
        new = not cache.available(url)
        raw = cache.get(url)
        if not raw:
            if cache.blocked or i == 0:
                break
            continue
        payload = json.loads(raw)
        if not payload.get("data"):
            print("Metadata error", str(payload.get("errors"))[:140])
            break
        for p in batch:
            rec = payload["data"].get("p" + p["paperId"][-8:])
            if (
                rec
                and rec["permalink"] == p["url"]
                and matches(p, rec["title"], [a["name"] for a in rec["authors"]["nodes"]])
            ):
                result[p["paperId"]] = rec
        if new:
            cache.next["escholarship.org"] = time.monotonic() + 32
            print("Metadata matched", len(result), flush=True)
    return result


def repair_links(raw, folder, url, page):
    # PDF text extraction can turn underscores into spaces. Only restore the same
    # printed path from a public URI annotation on this page.
    if "github.com/" not in raw:
        return raw
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    path = folder / "cache/arxiv" / (hashlib.sha256(url.encode()).hexdigest() + ".pdf")
    if not path.exists():
        return raw
    try:
        doc = PdfReader(path)
        for ref in doc.pages[page - 1].get("/Annots", []):
            action = ref.get_object().get("/A")
            if not action:
                continue
            uri = action.get_object().get("/URI", "")
            if not re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+", uri):
                continue
            repo = uri.removeprefix("https://")
            raw = raw.replace(repo.replace("_", " "), repo)
    except (PdfReadError, ValueError, KeyError, TypeError, AttributeError, IndexError):
        pass
    return raw


def documents(p, folder):
    yield p["url"], 0, p["b"]
    path = folder / "cache" / (p["paperId"][-8:] + ".json")
    if path.exists():
        full = json.loads(path.read_bytes())
        for page, raw in enumerate(full["pages"], 1):
            raw = repair_links(raw, folder, full["url"], page)
            raw = re.sub(r"(?<=[a-z])-\n(?=[a-z])", "", raw)
            raw = re.sub(r"(?m)^References\s*$[\s\S]*", "", raw)
            yield full["url"], page, " ".join(raw.split())


def links(docs):
    for url, page, text in docs:
        for m in re.finditer(
            r"(?:https?://)?(?:www\.)?(github\.com/[\w.-]+/\s*[\w.-]+(?:\s+[\w.-]+)?|osf\.io/[a-z0-9]{5}\b)",
            text,
            re.I,
        ):
            path = re.sub(r"(?<=[/_-])\s+", "", m[1]).split()[0].rstrip(".,").removesuffix(".git")
            context = text[max(m.start() - 125, 0) : m.start()]
            scope = re.match(r"/tree/([\w.-]+)/([\w-]+(?:/\s*[\w-]+)*)", text[m.end() :])
            subdir = re.sub(r"\s+", "", scope[2]).rstrip("/") if scope else ""
            # Avoid bibliography entries, tool dependencies and links to prior work.
            if not re.search(
                r"(?i)(?:our |the |all |[0-9.]|^|\s)(?:code|data(?:set)?|materials?|stimuli|scripts?|implementation|repository|resources?|pipeline|values used|preregist\w*)\b[^.;]{0,85}$",
                context,
            ):
                continue
            if re.search(
                r"(?i)(?:previous|prior|based on|adapted from|et al\.|doi\.org/|using the|github repository|downloaded from)[^.]{0,80}$",
                context[-42:],
            ):
                continue
            if re.search(r"(?i)(?:not (?:yet )?available|third.party|unofficial|baseline code)", context):
                continue
            yield dict(
                url="https://" + path,
                subdir=subdir,
                branch=scope[1] if scope else None,
                source=url,
                page=page,
                context=context,
                confidence="confirmed",
            )


def repository(p, claim, cache, offline):
    from collect import tree_files, repo_info, attribution, inspect_entry
    from repository_text import raw_file

    link = claim["url"]
    paths, api = tree_files(cache, link, offline)
    result = dict(link=link, claim=claim)
    if claim["subdir"]:
        paths = [p for p in paths if p.startswith(claim["subdir"] + "/")]
    if not paths:
        return result
    readme = next(
        (s for s in paths if s.lower() == (claim["subdir"] + "/README.md").lstrip("/").lower()), None
    )
    text = raw_file(cache, link, readme, offline)[0] if readme else ""
    code, _ = repo_info(link, b"", claim, (paths, api))
    attribution(dict(title=p["t"], doi=""), dict(url=claim["source"]), code, text, paths, api, [])
    inspect_entry(cache, code, offline)
    result.update(code=code, files=paths, readme=text)
    return result


def repositories(items, out, offline=False):
    cache = Cache(out / "cache/projects", False)
    repos = {}
    for p in items:
        for claim in links(documents(p, out)):
            if claim["url"].startswith("https://github.com/"):
                repos[p["paperId"]] = repository(p, claim, cache, offline)
                break
    return repos


def osf_projects(items, out, offline):
    cache = Cache(out / "cache/osf", False)
    by_id = {}
    for p in items:
        for claim in links(documents(p, out)):
            if not claim["url"].startswith("https://osf.io/"):
                continue
            key = claim["url"].split("/")[-1].lower()
            endpoint = f"https://api.osf.io/v2/nodes/{key}/files/osfstorage/"
            path = cache.folder / (key + ".json")
            if path.exists():
                data = path.read_bytes()
            elif not offline or cache.available(endpoint):
                data = cache.get(endpoint)
            else:
                data = b""
            try:
                nodes = json.loads(data)["data"]
                files = [f["attributes"]["name"] for f in nodes if f["attributes"]["kind"] == "file"]
                for node in nodes[:8]:
                    info = node["attributes"]
                    if info["kind"] != "folder" or not re.fullmatch(r"[a-f0-9]{24}", node["id"]):
                        continue
                    url = endpoint + node["id"] + "/"
                    if offline and not cache.available(url):
                        continue
                    children = json.loads(cache.get(url) or b'{"data":[]}').get("data", [])
                    files.extend(
                        info["name"] + "/" + x["attributes"]["name"]
                        for x in children
                        if x["attributes"]["kind"] == "file"
                    )
            except (ValueError, KeyError, TypeError):
                files = []
            by_id[p["paperId"]] = dict(claim=claim, link=claim["url"], files=files)
            break
    return by_id


def check_public_links(payload):
    for url in re.findall(r'https?://[^"]+', payload, re.I):
        if not url.startswith("https://") or re.search(r"[?#@\\]", unquote(url)):
            raise ValueError("Unsafe link in public projection")


def export(items, out, offline):
    from survey import survey, kdd_facts

    meta = official_items(items, out, offline)
    projects = repositories(items, out, offline)
    osf = osf_projects(items, out, offline)
    rows = []
    for p in items:
        key = p["paperId"]
        row = survey(p, list(documents(p, out)), [z[key] for z in (projects, osf) if key in z], meta.get(key))
        rows.append(row)
    # Do not include PDF contact details or anonymous access tokens in a review export.
    safe = re.sub(
        r"[\w.+-]+@[\w.-]+\.\w+|(?i:view_only|token)=[\w-]+",
        "[redacted]",
        json.dumps(rows, ensure_ascii=False),
    )
    save(out / "results.json", json.loads(safe))
    prior = json.loads((out.parent / "kdd-2026-tf/results.json").read_bytes())
    facts = {
        "cogsci-2026": {r["paperId"]: r["facts"] for r in rows},
        "kdd-2026": {r["doi"]: kdd_facts(r) for r in prior},
    }
    if len(facts["kdd-2026"]) != 84:
        raise ValueError("Expected the KDD subset")

    # No private evidence snippets or raw responses in the browser.
    def encode(v):
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))

    parts = []
    for name, entries in facts.items():
        body = ",\n".join("  " + encode(key) + ":" + encode(value) for key, value in entries.items())
        parts.append(encode(name) + ":{\n" + body + "\n}")
    compact = "{\n" + ",\n".join(parts) + "\n}"
    check_public_links(compact)
    source = f'export const checked="{date.today().isoformat()}"\nexport const facts=' + compact + "\n"
    (out / "research-facts.js").write_text(source, "utf8", newline="\n")
    print("Processed", len(rows), "metadata", len(meta), "KDD", len(prior))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--offline", action="store_true")
    offline = parser.parse_args().offline
    items = catalog()
    out = runtime_home() / "reproducibility/cogsci-2026"
    if not offline:
        preprints(items, out)
    export(items, out, offline)
