"""Optional public metadata and document fallbacks. No credentials or redirects."""

import json
import re
from urllib.parse import urlsplit, urlencode
import xml.etree.ElementTree as ET

PDF_HOSTS = {
    "arxiv.org",
    "openreview.net",
    "proceedings.mlr.press",
    "papers.nips.cc",
    "aclanthology.org",
    "eprints.soton.ac.uk",
    "repository.tudelft.nl",
    "ora.ox.ac.uk",
    "dl.acm.org",
    "proceedings.neurips.cc",
    "ir.cwi.nl",
    "www.cse.cuhk.edu.hk",
}


def norm(value):
    return re.sub("[^a-z0-9]", "", (value or "").lower())


def metadata(cache, url, attempts):
    data = cache.get(url)
    try:
        item = json.loads(data or "{}")
        if isinstance(item, dict) and item:
            return item
    except ValueError:
        pass
    attempts.append(
        dict(
            url=url,
            reason=cache.log.get(url, {}).get("status", "blocked") if not data else "invalid metadata",
        )
    )
    return {}


def candidates(p, cache, attempts):
    doi = p["doi"]
    url = (
        "https://api.semanticscholar.org/graph/v1/paper/DOI:"
        + doi
        + "?fields=externalIds,openAccessPdf,title"
    )
    item = metadata(cache, url, attempts)
    if (item.get("externalIds") or {}).get("DOI", "").lower() == doi.lower() and norm(
        item.get("title")
    ) == norm(p["title"]):
        yield (item.get("openAccessPdf") or {}).get("url"), url, "version unknown"
    elif item:
        attempts.append(dict(url=url, reason="title or DOI mismatch"))
    url = "https://api.openalex.org/works/https://doi.org/" + doi
    item = metadata(cache, url, attempts)
    if (item.get("doi") or "").lower() == "https://doi.org/" + doi.lower() and norm(
        item.get("title")
    ) == norm(p["title"]):
        for loc in item.get("locations") or []:
            if loc.get("is_oa") and loc.get("pdf_url"):
                yield loc["pdf_url"], url, loc.get("version") or "version unknown"
        if not any(x.get("pdf_url") and x.get("is_oa") for x in item.get("locations") or []):
            attempts.append(dict(url=url, reason="no OA PDF"))
    elif item:
        attempts.append(dict(url=url, reason="title or DOI mismatch"))
    # Shorter phrase handles punctuation and hyphens in title indexing.
    phrase = " ".join(p["title"].split()[:4]).strip(':,"')
    url = "https://export.arxiv.org/api/query?" + urlencode(
        {"search_query": 'ti:"' + phrase + '"', "max_results": 10}
    )
    try:
        feed = ET.fromstring(cache.get(url))
        for entry in feed.findall("{*}entry"):
            if norm(entry.findtext("{*}title")) != norm(p["title"]):
                continue
            if not any(
                len(norm(n.text)) >= 5 and norm(n.text) in norm(p["authors"])
                for n in entry.findall("{*}author/{*}name")
            ):
                continue
            identifier = entry.findtext("{*}id", "").split("/")[-1]
            if re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", identifier):
                yield "https://arxiv.org/pdf/" + identifier, url, "preprint"
                return
        attempts.append(dict(url=url, reason="no verified title/author"))
    except ET.ParseError:
        attempts.append(dict(url=url, reason=cache.log.get(url, {}).get("status", "invalid feed")))


def supplement(p, full, cache, parse):
    attempts = [dict(reason=full["status"]), dict(source="Unpaywall", reason="no contact email configured")]
    seen = set()
    for url, source, version in candidates(p, cache, attempts):
        if not url or url in seen:
            continue
        seen.add(url)
        parts = urlsplit(url)
        if (
            parts.scheme != "https"
            or parts.netloc not in PDF_HOSTS
            or parts.query
            and parts.hostname != "openreview.net"
        ):
            attempts.append(dict(url=url.split("?")[0], reason="landing page or unsupported host"))
            continue
        if parts.hostname == "arxiv.org":
            url = url.replace("/abs/", "/pdf/")
            version = "preprint"
        if cache.log.get(url, {}).get("status") == "size limit":
            attempts.append(dict(url=url, reason="size limit"))
            continue
        data = cache.get(url, True)
        if not data:
            attempts.append(dict(url=url, reason=cache.log.get(url, {}).get("status", "blocked")))
            continue
        try:
            pages = parse(data)
        except Exception as exc:
            attempts.append(dict(url=url, reason=type(exc).__name__))
            continue
        if not pages or norm(p["title"]) not in norm(pages[0]):
            attempts.append(dict(url=url, reason="PDF title mismatch"))
            continue
        return dict(status="ok", url=url, match=source, version=version, pages=pages, attempts=attempts)
    return dict(full, attempts=attempts)


def original_datasets(cache, public, offline):
    # Check only directory listings, never the data files.
    for repo, names in {
        "zhouhaoyi/ETDataset": {f"ETT{k}{i}": f"ETT-small/ETT{k}{i}.csv" for k in "hm" for i in "12"},
        "Mcompetitions/M4-methods": {"M4": "Dataset/Train/Yearly-train.csv"},
    }.items():
        url = "https://api.github.com/repos/" + repo + "/git/trees/HEAD?recursive=1"
        if offline and not cache.available(url):
            continue
        tree = metadata(cache, url, [])
        files = {x["path"] for x in tree.get("tree", []) if x["type"] == "blob"}
        for name, path in names.items():
            if path in files:
                public[name] = dict(
                    origin="original",
                    type="file listing",
                    url=url,
                    snippet=path,
                    confidence="confirmed",
                    date=cache.log[url]["date"],
                    mirror=public.get(name),
                    download="https://github.com/" + repo + "/tree/HEAD/" + path.rsplit("/", 1)[0],
                )


def citation_files(cache, link, paths, offline):
    if urlsplit(link).hostname != "github.com":
        return []
    records = []
    for path in sorted(paths):
        if not re.fullmatch(r"(?:citation\.cff|(?:citation|cite|paper)\.bib)", path, re.I):
            continue
        url = "https://raw.githubusercontent.com" + urlsplit(link).path + "/HEAD/" + path
        if not offline or cache.available(url):
            records.append((path, url, cache.get(url).decode("utf8", "replace")))
    return records


def inspect_entry(cache, code, offline):
    """Read at most two matching entry files. Never import or execute them."""
    entries = code["entries"]
    if not entries or not code["url"].startswith("https://github.com/"):
        return
    selected = list(dict.fromkeys(paths[0] for paths in entries.values()))[:2]
    for path in selected:
        if not re.fullmatch(r"[\w./-]+\.(?:sh|py)", path) or ".." in path.split("/"):
            continue
        url = "https://raw.githubusercontent.com" + urlsplit(code["url"]).path + "/HEAD/" + path
        if offline and not cache.available(url):
            continue
        text = cache.get(url).decode("utf8", "replace")
        for k, pattern in {
            "training": r"\blaunch_training\(|--is_training[ =]+1\b|\b(?:trainer|model|experiment|exp|engine)\.(?:fit|train)\(|\boptimizer\.step\(|\btrain(?:_model)?\(|python[3 ]+\S*train\w*\.py",
            "evaluation": r"\blaunch_evaluation\(|--is_training[ =]+0\b|\b(?:trainer|exp|experiment|engine)\.(?:evaluate|test|predict)\(|\b(?:evaluate|test_model)\(",
        }.items():
            match = re.search(pattern, text)
            if not match:
                continue
            if path not in entries.setdefault(k, []):
                entries[k].append(path)
            code[k] = "yes"
            code["evidence"][k] = dict(
                type="entry",
                url=url,
                snippet=path,
                operation=match[0],
                line=text.count("\n", 0, match.start()) + 1,
                confidence="inferred",
            )
