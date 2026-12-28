"""Local, read-only paper audit. No model calls or execution of downloaded code."""

import argparse
from experiments import collect_experiments
from static_checks import inspect_sources
from repository_text import read_repository
from report import report, package, save_csv
import hashlib
import html
import io
import json
import logging
import os
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import requests
from pypdf import PdfReader

from sources import inspect_entry, PDF_HOSTS, supplement, original_datasets, citation_files
from evidence import EXTRA, attribution, dataset, efficiency_table, evaluate

ROOT = Path(__file__).resolve().parents[3]
UNKNOWN = "unknown"
logging.getLogger("pypdf").setLevel(logging.ERROR)


def runtime_home():
    configured = os.environ.get("PAPER_TOOLKIT_HOME")
    home = Path(configured).expanduser() if configured else Path.home() / "Paper-Toolkit"
    if not home.is_absolute() or home.resolve().is_relative_to(ROOT):
        raise ValueError("Set PAPER_TOOLKIT_HOME to an absolute directory outside the repository")
    return home.resolve()


def papers(collection, subject):
    js = """
    import {loadCatalog} from './scripts/catalog/load.mjs'
    const [id, subject] = process.argv.slice(1)
    const c = loadCatalog().collections.find(x=>x.collectionId===id)
    const rows = new Map()
    for (const p of c.papers) {
      const doi = p.doi || p.d
      if (!doi?.startsWith('10.') ||
          !(c.guideData?.entries[p.d]?.subjects ?? p.subjects ?? []).includes(subject)) continue
      rows.set(doi.toLowerCase(), {doi,title:p.t,zh:p.z,abstract:p.b,authors:p.a})
    }
    console.log(JSON.stringify([...rows.values()]))
    """
    rows = json.loads(
        subprocess.check_output(["node", "--input-type=module", "-e", js, collection, subject], cwd=ROOT)
    )
    if not rows or (collection == "kdd-2026" and subject == "tf" and len(rows) != 84):
        raise ValueError("Check catalog selection")
    return rows


def save(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf8")
    tmp.replace(path)


class Cache:
    def __init__(self, folder, retry):
        self.folder = folder
        folder.mkdir(parents=True, exist_ok=True)
        self.index = folder / "requests.json"
        self.log = json.loads(self.index.read_bytes()) if self.index.exists() else {}
        self.next = {}
        self.blocked = set()
        self.retry = set(self.log) if retry else set()
        self.session = requests.Session()
        self.session.auth = lambda request: request  # Ignore netrc credentials, preserve proxy settings.
        self.session.headers["User-Agent"] = (
            "PaperReadingRoom/1.0 (+https://github.com/James-FE/Paper-Reading-Room)"
        )

    def available(self, url):
        return (
            self.log.get(url, {}).get("status") == "ok"
            and (self.folder / (hashlib.sha256(url.encode()).hexdigest() + ".bin")).exists()
        )

    def get(self, url, pdf=False):
        host = urlsplit(url).hostname
        if urlsplit(url).scheme != "https" or host not in PDF_HOSTS | {
            "escholarship.org",
            "api.osf.io",
            "api.openalex.org",
            "raw.githubusercontent.com",
            "arxiv.org",
            "export.arxiv.org",
            "api.semanticscholar.org",
            "github.com",
            "api.github.com",
            "huggingface.co",
        }:
            raise ValueError("Unknown source")
        filename = hashlib.sha256(url.encode()).hexdigest() + (".pdf" if pdf else ".bin")
        path = self.folder / filename
        record = self.log.get(url)
        if record and record["status"] == "ok" and path.exists():
            return path.read_bytes()
        if record and url not in self.retry and record["status"] != "ok":
            return b""
        self.retry.discard(url)
        if host in self.blocked:
            self.log[url] = dict(status="host paused", date=date.today().isoformat())
            save(self.index, self.log)
            return b""
        group = "arxiv" if host.endswith("arxiv.org") else host
        time.sleep(max(0, self.next.get(group, 0) - time.monotonic()))
        status = "empty"
        data = b""
        try:
            with self.session.get(url, timeout=(6, 18), stream=True, allow_redirects=False) as r:
                if r.status_code != 200:
                    status = str(r.status_code)
                    if r.status_code in (401, 403, 429):
                        self.blocked.add(host)
                else:
                    limit = (24 if pdf else 3) * 1024**2
                    buf = bytearray()
                    for chunk in r.iter_content(65536):
                        buf.extend(chunk)
                        if len(buf) > limit:
                            status = "size limit"
                            break
                    else:
                        if pdf and not buf.startswith(b"%PDF"):
                            status = "not PDF"
                        elif buf:
                            data = bytes(buf)
                            path.write_bytes(data)
                            status = "ok"
        except requests.RequestException as exc:
            status = type(exc).__name__
        self.next[group] = time.monotonic() + (3.1 if group == "arxiv" else 1.1)
        self.log[url] = dict(status=status, date=date.today().isoformat())
        save(self.index, self.log)
        return data


def norm(value):
    return re.sub("[^a-z0-9]", "", value.lower())


def search(p, cache):
    terms = " ".join(re.findall("[a-zA-Z0-9]+", p["title"])[:8])
    url = "https://export.arxiv.org/api/query?" + urlencode(
        {"search_query": 'ti:"' + terms + '"', "max_results": 5}
    )
    raw = cache.get(url)
    if raw:
        try:
            for entry in ET.fromstring(raw).findall("{*}entry"):
                authors = [norm(x.text or "") for x in entry.findall("{*}author/{*}name")]
                if norm(entry.findtext("{*}title", "")) == norm(p["title"]) and any(
                    len(a) >= 5 and a in norm(p["authors"]) for a in authors
                ):
                    yield entry.findtext("{*}id", "").split("/")[-1], url
        except ET.ParseError:
            pass
    url = (
        "https://api.semanticscholar.org/graph/v1/paper/DOI:"
        + p["doi"]
        + "?fields=externalIds,openAccessPdf,title"
    )
    try:
        item = json.loads(cache.get(url) or "{}")
        ids = item.get("externalIds") or {}
        if (
            norm(item.get("title") or "") == norm(p["title"])
            and ids.get("DOI", "").lower() == p["doi"].lower()
        ):
            yield ids.get("ArXiv", ""), url
    except ValueError:
        pass


def extract_pages(raw):
    # Isolate costly PDF streams so a slow document cannot stall the queue.
    return [page.extract_text() or "" for page in PdfReader(io.BytesIO(raw)).pages]


def parse_pdf(raw):
    proc = subprocess.run(
        [sys.executable, "-B", str(Path(__file__).resolve()), "--parse-stdin"],
        input=raw,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=90,
        check=True,
    )
    return json.loads(proc.stdout)


def fulltext(p, cache):
    reasons = []
    attempted = set()
    for identifier, source in search(p, cache):
        if not re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", identifier or ""):
            continue
        base = identifier.split("v")[0]
        if base in attempted:
            continue
        attempted.add(base)
        url = "https://arxiv.org/pdf/" + identifier
        raw = cache.get(url, True)
        if not raw:
            reasons.append("PDF unavailable")
            continue
        try:
            pages = parse_pdf(raw)
        except Exception as e:
            reasons.append("parse " + type(e).__name__)
            continue
        if not pages or norm(p["title"]) not in norm(pages[0]):
            reasons.append("first page mismatch or no text")
            continue
        return dict(status="ok", url=url, match=source, pages=pages)
    return dict(status=", ".join(dict.fromkeys(reasons)) or "no verified match", pages=[])


def clean(text):
    return re.sub(r"\s+", " ", re.sub(r"(?<=[a-z])-\s*\n(?=[a-z])", "", text)).strip()


LINK = re.compile(r"https?://(?:www\.)?(github\.com|gitlab\.com|huggingface\.co)/([\w.-]+)/([\w.-]+)", re.I)
CLAIM = re.compile(
    r"\b(?:our (?:source |project )?(?:code|implementation|repository)|(?:source |the )?code (?:is |and |can |available|at|has |are |for (?:our|this) )|code\s*:|we (?:release|provide|publish|open.source) (?:our |the )?(?:code|implementation|repository)|(?:core )?implementation of (?:our|this) (?:method|model|work)|implementation (?:is |can |available)|official implementation)",
    re.I,
)


def documents(p, full):
    yield "abstract", "https://doi.org/" + p["doi"], "abstract", p["abstract"]
    for n, page in enumerate(full["pages"], 1):
        yield "pdf", full["url"], n, clean(page)


def official(p, full):
    for kind, url, page, text in documents(p, full):
        for m in LINK.finditer(text):
            before = re.split(r"(?<=[.!?])\s+(?=[A-Z])", text[max(0, m.start() - 110) : m.start()])[-1]
            if not CLAIM.search(before) or re.search(
                r"baseline|based on|adapted from|follow|third.party|dataset (?:is |at)|their code",
                before,
                re.I,
            ):
                continue
            name = m[3].rstrip(".").removesuffix(".git")
            if name and ".." not in name and m[2] not in ("..", ".", "orgs", "datasets", "spaces"):
                return (
                    "https://" + m[1].lower() + "/" + m[2] + "/" + name,
                    evidence(kind, url, page, text, m, "confirmed"),
                )
    return UNKNOWN, None


def evidence(kind, url, page, text, match, level="inferred"):
    return dict(
        type=kind,
        url=url,
        page_or_section=page,
        confidence=level,
        snippet=text[max(0, match.start() - 65) : match.end() + 55],
    )


def acquire(rows, folder, retry=False, enrich=False):
    cache = Cache(folder / "cache", retry)
    start = time.monotonic()
    clock = cache.folder / "elapsed"
    elapsed = float(clock.read_text()) if clock.exists() else 0
    for i, p in enumerate(rows, 1):
        path = cache.folder / (hashlib.sha256(p["doi"].encode()).hexdigest() + ".json")
        full = json.loads(path.read_bytes()) if path.exists() else None
        extra = path.with_suffix(".oa.json")
        previous = json.loads(extra.read_bytes()) if extra.exists() else None
        if previous and previous["status"] == "ok":
            full = previous
        if not full or (retry and full["status"] != "ok"):
            full = fulltext(p, cache)
            full["checked"] = date.today().isoformat()
            save(path, full)
        if full["status"] != "ok" and enrich and (retry or not previous):
            full = supplement(p, full, cache, parse_pdf)
            full["checked"] = date.today().isoformat()
            save(extra, full)
        link, _ = official(p, full)
        if urlsplit(link).hostname == "github.com":
            cache.get(link)
        clock.write_text(str(elapsed + time.monotonic() - start))
        if i % 5 == 0 or i == len(rows):
            print(f"{i}/{len(rows)}", dict(Counter(r["status"] for r in cache.log.values())), flush=True)
    return cache


# Public mirrors establish availability of a named benchmark, not the authors' split.
MIRRORS = {
    "thuml/Time-Series-Library": {
        **{name: "ETT-small/" + name + ".csv" for name in ("ETTh1", "ETTh2", "ETTm1", "ETTm2")},
        "Electricity": "electricity/electricity.csv",
        "Traffic": "traffic/traffic.csv",
        "Weather": "weather/weather.csv",
        "Exchange Rate": "exchange_rate/exchange_rate.csv",
        "ILI": "illness/national_illness.csv",
    },
    "Salesforce/lotsa_data": {
        **{"PEMS0" + n: "PEMS0" + n + "/data-" for n in "3478"},
        "PEMS-BAY": "PEMS_BAY/data-",
        "Solar": "solar_power/data-",
    },
}


def mirrors(cache, offline):
    result = {}
    for repo, paths in MIRRORS.items():
        url = "https://huggingface.co/api/datasets/" + repo
        if offline and not cache.available(url):
            continue
        try:
            item = json.loads(cache.get(url) or "{}")
        except ValueError:
            continue
        if item.get("id") != repo or item.get("gated") is not False or item.get("private") is not False:
            continue
        for name, prefix in paths.items():
            found = next(
                (x["rfilename"] for x in item["siblings"] if x["rfilename"].startswith(prefix)), None
            )
            if found:
                result[name] = dict(
                    type="file listing",
                    url=url,
                    snippet=found,
                    confidence="confirmed",
                    date=cache.log[url]["date"],
                    download="https://huggingface.co/datasets/" + repo + "/resolve/main/" + found,
                )
    return result


ALIASES = {
    **{
        n: n
        for n in [
            "ETTh1",
            "ETTh2",
            "ETTm1",
            "ETTm2",
            "Weather",
            "Traffic",
            "M4",
            "M5",
            "KnowAir",
            "NREL",
            "Milan",
            "FRED-MD",
            "WTH",
            "Wind",
            "Wiki",
            "Monash",
            "GIFT-Eval",
        ]
    },
    "Electricity": r"Electricity(?![- ](?:Price|transformer))|ECL",
    "EPF": r"Electricity[- ]Price Forecasting|EPF",
    "Exchange Rate": r"Exchange[- ]?Rate|Exchange",
    "ILI": r"ILI|Illness|Influenza.like Illness",
    "Solar": r"Solar(?:[- ]Energy)?",
    "METR-LA": r"METR[-_ ]?LA",
    "PEMS-BAY": r"PEMS[-_ ]?BAY",
    **{"PEMS0" + n: r"PEMS[-_ ]?D?0?" + n for n in "3478"},
    "PEMS": r"PEMS(?![-_ ]?(?:BAY|D?\d))",
    "ETT": r"ETT(?![- ]?(?:h|m)\d)",
}
ALIASES.update({k: "ETT[-_ ]?" + k[3:] for k in ("ETTh1", "ETTh2", "ETTm1", "ETTm2")})
ALIASES.update(
    {
        "ETTh": "ETT[-_ ]?h",
        "ETTm": "ETT[-_ ]?m",
        "Electricity": r"Electricity(?![- ](?:Price|transformer))|ECL|ElectricityLoadDiagrams",
        "Weather": r"Weather|WTH",
        "PhysioNet": "PhysioNet",
        "USHCN": "USHCN",
        "MIMIC-III": "MIMIC[- ]?III",
        "ETT": r"ETT(?![-_ ]?[hm])",
    }
)
del ALIASES["WTH"]
DATA = {k: re.compile(r"\b(?:" + v + r")\b", re.I) for k, v in ALIASES.items()}
SETUP = re.compile(
    r"\b(?:datasets?|benchmarks?|experimental setup|experiments?|implementation details|training details|computational cost|hardware|reproducibility|appendix)\b",
    re.I,
)
PRIVATE = re.compile(
    r"\b(?:private|proprietary|confidential|non.public|in.house|internal) (?:\w+ ){0,3}data(?:set)?s?\b|(?:our |the )?data(?:set)?s? (?:is|are) not publicly available",
    re.I,
)
PUBLIC = re.compile(
    r"\b(?:we (?:conduct|perform|evaluate|test|experiment|use|validate|benchmark)[^.]{0,75}|experiments? (?:on|across) )(?:(?:\d+|[a-z]+) )?public(?:ly available)? (?:\w+ ){0,3}(?:datasets?|benchmarks?)\b",
    re.I,
)
GPU = r"(?:[AH](?:100|800|40|30|10G?)|[VT]100|T4|L40S?|RTX\s*(?:A?\d{4})(?:\s*Ti)?|B200|MI[23]00X)"
HW = {
    **EXTRA,
    "gpu": r"\b" + GPU + r"\b",
    "gpu_count": r"(?<![.\d])\b(single|one|two|four|eight|\d{1,2})\s*(?:[x×]\s*)?(?:NVIDIA\s*)?(?:Tesla\s*)?(?:"
    + GPU
    + r"|GPUs?(?![- ](?:hours?|temperature|memory|utilization|power|usage|time|days?)))\b",
    "vram": GPU + r"[\s,(/-]*(?:GPUs?\s*)?(?:with\s*)?(\d{1,5}\s*[MG]i?B)\b",
    "memory_used": r"GPU Memory\s*[<≤]\s*\d+\s*Gi?B usage|(?:peak (?:GPU )?memory (?:usage|consumption)|uses? (?:only )?)\s*(?:of|is|:)?\s*\d+(?:\.\d+)?\s*Gi?B(?: of GPU memory)?",
    "training_time": r"\b(?:training (?:time(?: of [\w-]+ is (?:therefore )?)?|takes?|requires?)|trained (?:for|in)|to train (?:for|in))\s*(?:(?:of|is|was|about|approximately|only|around|roughly|≈|:)\s*){0,3}\d+(?:\.\d+)?(?:[–-]\d+(?:\.\d+)?)?\s*(?:seconds?|minutes?|hours?|days?|hrs?|mins?|[hms])\b(?: per (?:epoch|step|iteration|model))?",
    "gpu_hours": r"\b\d+(?:\.\d+)?\s*GPU[- ]hours?\b",
    "cpu": r"\b(?:Intel (?:Xeon|Core)|AMD (?:EPYC|Ryzen))[\w ()-]{0,24}",
    "ram": r"\b\d+\s*Gi?B (?:of )?(?:system )?RAM\b",
    "software": r"\b(?:PyTorch|TensorFlow|CUDA|Python|JAX|Keras)(?:\s*v?\d+(?:\.\d+){1,3})?\b",
    "commercial_api": r"\b(?:we (?:use|call|query)|requires?) (?:the )?(?:OpenAI|GPT-4\w*|Claude|Gemini) API\b",
    "special_hardware": r"\b(?:we use|run on|requires?) (?:a |an )?(?:TPU|FPGA|ASIC)\b",
}


def repo_info(link, raw, claim, tree=([], None)):
    fields = "accessible readme training evaluation dependencies preprocessing weights license instructions".split()
    code = dict.fromkeys(fields, UNKNOWN)
    code["dependency_paths"] = []
    code.update(url=link, platform=urlsplit(link).hostname or UNKNOWN, evidence={})
    if claim:
        code["evidence"]["url"] = claim
    files, api = tree
    if (not raw and not files) or urlsplit(link).hostname != "github.com":
        return code, ""
    body = raw.decode("utf8", "replace")
    paths = set(re.findall(r'"path":"([^"]+)"', body)) - {"/"}
    if not files and (not paths or urlsplit(link).path.lower() not in body.lower()):
        return code, ""
    article = re.search(r"<article\b.*?</article>", body, re.S)
    readme = clean(html.unescape(re.sub("<[^>]+>", " ", article[0]))) if article else ""

    def mark(field, snippet, level="confirmed", source=link):
        code[field] = "yes"
        code["evidence"][field] = dict(url=source, type="repository", snippet=snippet[:140], confidence=level)

    mark("accessible", ", ".join(sorted(paths or files)), source=api if files and not paths else link)
    paths.update(files)
    for field, pattern in {
        "readme": r"readme(?:\.\w+)?",
        "dependencies": r"(?:requirements.*\.txt|environment\.ya?ml|pyproject\.toml|setup\.py|Pipfile)",
        "preprocessing": r"(?:preprocess|prepare_data|process_data)[\w.-]*\.(?:py|sh)",
        "license": r"licen[cs]e(?:\.\w+)?",
        "weights": r".+\.(?:pth|ckpt|safetensors)",
    }.items():
        matches = [
            s
            for s in sorted(paths)
            if re.fullmatch(pattern, s.split("/")[-1], re.I)
            and (field not in ("license", "readme") or "/" not in s)
        ]
        if field == "dependencies":
            code["dependency_paths"] = matches
        if matches:
            mark(field, matches[0], source=api if matches[0] in files else link)
    for field, pattern in {
        "weights": r"download (?:the )?(?:pre.?trained (?:weights|models)|checkpoints)",
        "instructions": r"(?:download (?:the )?(?:data|dataset)|datasets? (?:are |is )?available (?:at|here|from))",
    }.items():
        m = re.search(pattern, readme, re.I)
        if m and code[field] == UNKNOWN:
            mark(field, m[0], "inferred")
    code["paths"] = sorted(paths)
    return code, readme


def analyze(
    p,
    full,
    raw,
    public,
    checked,
    tree=([], None),
    metadata=(),
    entry_cache=None,
    offline=True,
    repository=("", "", {}),
):
    link, claim = official(p, full)
    code, readme = repo_info(link, raw, claim, tree)
    paths = code.pop("paths", [])
    description = re.search(r'<meta name="description" content="([^"]+)"', raw.decode("utf8", "replace"))
    if description:
        metadata = [*metadata, ("description", link, html.unescape(description[1]))]
    attribution(p, full, code, readme, paths, tree[1], metadata)
    if entry_cache is not None:
        inspect_entry(entry_cache, code, offline)
    docs = list(documents(p, full))
    if readme:
        docs.append(("README", link, "README", readme))
    hardware = {key: [] for key in HW}
    used, mentions, signals = {}, {}, {}
    for kind, url, page, text in docs:
        text = re.split(r"\nReferences\s*\n|\bReferences\s+\[1\]", text, maxsplit=1)[0]
        text = re.sub(r"\bETT([hm])1/2", r"ETT\g<1>1, ETT\g<1>2", text)

        def cite(match, level="inferred"):
            return evidence(kind, url, page, text, match, level)

        for field, pattern in {
            "private": PRIVATE.pattern,
            "core_private": r"\b(?:we (?:only |exclusively )?(?:use|evaluate on) (?:a |the )?(?:private|proprietary) dataset (?:for (?:all )?evaluation|exclusively)|(?:only|sole|core) dataset (?:is |was )?(?:private|proprietary|unavailable))\b",
            "blocked": r"\brequires? (?:a |an )?(?:discontinued|unavailable) (?:device|service|API)\b",
            "public": PUBLIC.pattern,
            "industrial": r"\b(?:industrial|enterprise|commercial|real.world business) datasets?\b",
            "application": r"(?:data(?:set)?s? (?:is |are )?(?:available |accessible )?(?:only )?(?:upon|on|by) (?:reasonable )?request|requires? (?:an? )?(?:application|data use agreement))",
            "promise": r"(?:code|implementation|repository).{0,30}(?:will be|coming soon)|we will (?:release|publish) (?:the |our )?code",
            "closed": r"(?:our |the )?(?:source )?code (?:is not publicly available|cannot be (?:released|shared)|will not be released)",
            "third_party": r"third.party (?:implementation|reproduction) (?:of our (?:model|method) )?at https://github.com/[\w./-]+",
        }.items():
            m = re.search(pattern, text, re.I)
            if not m:
                continue
            ctx = text[max(0, m.start() - 115) : m.end() + 55]
            if field == "application" and re.search(r"checkpoints?|model weights", ctx, re.I):
                signals.setdefault("weights_request", cite(m))
                continue
            if field == "private" and (
                not re.search(
                    r"we (?:use|test|evaluate|collect|conduct)|experiments? (?:on|with)|evaluat\w+ on|our (?:own )?|(?:the )?datasets? (?:is|are) not publicly available",
                    ctx,
                    re.I,
                )
                or re.search(
                    r"without|not rely|previous work|other methods|\bno (?:non.public|private|proprietary)",
                    ctx,
                    re.I,
                )
            ):
                continue
            signals.setdefault(field, cite(m))
        for key, rx in DATA.items():
            for m in rx.finditer(text):
                if key in used:
                    break
                window = text[max(0, m.start() - 180) : m.end() + 115]
                left = text[max(0, m.start() - 280) : m.start()]
                nearby = text[max(0, m.start() - 40) : m.end() + 45]
                if key in (
                    "Traffic",
                    "Weather",
                    "Electricity",
                    "Exchange Rate",
                    "Solar",
                    "Wind",
                    "Wiki",
                    "M4",
                    "M5",
                ):
                    if (
                        re.search(r"[-\w]$", left)
                        or m[0].islower()
                        or re.search(
                            r"(?:traffic|solar|wind|electricity|weather) (?:flow|power|forecast|predict|speed|demand|consumption|condition)",
                            nearby,
                            re.I,
                        )
                    ):
                        continue
                if re.search(
                    r"related work|for (?:example|illustration)|e\.g\.|previous (?:work|studies)|prior work|such as|in contrast to",
                    left[-115:],
                    re.I,
                ) or re.search(r"\[\d+\].{0,35}\b(?:19|20)\d\d\.", left[-65:]):
                    mentions.setdefault(key, cite(m))
                    continue
                table = re.search(r"\b(?:MSE|MAE|RMSE|MAPE|CRPS)\b", window) and re.search(r"\d\.\d+", nearby)
                context = SETUP.search(window) and re.search(
                    r"\b(?:we (?:use|conduct|test|evaluate|consider|select|adopt|experiment)|experiment\w*|evaluat\w+|results?|benchmarks?|training|split|test set|datasets? (?:include|used|are)|train/val|statistics of)\b",
                    left + window,
                    re.I,
                )
                if kind == "README":
                    context = re.search(r"--data(?:set)?\s+" + re.escape(m[0]) + r"\b", nearby, re.I)
                    table = False
                if kind != "README" and re.search(
                    r"\bwe (?:(?:only|exclusively) )?(?:use|evaluate on|test on|experiment on|train on)\s+(?:the )?$",
                    left,
                    re.I,
                ):
                    context = True
                if (
                    key in {"Weather", "Traffic", "Wind", "Solar", "Electricity", "Exchange Rate"}
                    and kind != "README"
                    and not table
                ):
                    named = (
                        re.search(r"\b(?:ETT[hm]\d|PEMS\d+|ECL)\b", window, re.I)
                        or re.search(r"(?:dataset|benchmark|--data)\s*[:(]?\s*$", left, re.I)
                        or re.match(r"\s*(?:\([^)]{1,22}\) )?(?:dataset|benchmark)\b", text[m.end() :], re.I)
                    )
                    context = context and named
                if context or table:
                    used[key] = dataset(key, m, text, public.get(key), cite(m))
                else:
                    mentions.setdefault(key, cite(m))
        if kind == "pdf":
            efficiency_table(text, p["title"], link, hardware, cite)
        for key, pattern in HW.items():
            for m in re.finditer(pattern, text, re.I):
                window = text[max(0, m.start() - 100) : m.end() + 75]
                if re.search(
                    r"(?:prior work|other models|reported by|e\.g\.|for example|baseline uses)", window, re.I
                ):
                    continue
                if key in ("gpu", "gpu_count", "vram") and not re.search(
                    r"\b(?:GPUs?|NVIDIA|Tesla|RTX|accelerators?|trained|training|experiments?)\b",
                    window,
                    re.I,
                ):
                    continue
                if key == "memory_used" and "memory" not in m[0].lower():
                    continue
                value = clean(m[1] if m.lastindex else m[0])
                if key == "gpu_count":
                    value = {"single": "1", "one": "1", "two": "2", "four": "4", "eight": "8"}.get(
                        value.lower(), value
                    )
                if key in ("gpu", "vram"):
                    value = value.replace(" ", "").upper()
                if value not in [v["value"] for v in hardware[key]] and len(hardware[key]) < 6:
                    hardware[key].append(dict(value=value, evidence=cite(m)))
    for key in ("ETT", "PEMS"):
        if any(k != key and k.startswith(key) for k in used):
            used.pop(key, None)
    markdown, readme_url, software = repository
    experiments = collect_experiments(
        markdown, readme_url, paths, DATA, used, public, code, full, entry_cache
    )
    software = dict(software)
    code["somef"] = software.pop("somef", UNKNOWN)
    code["dependencies"] = dict(software, status=code["dependencies"], paths=code.pop("dependency_paths"))
    inspect_sources(entry_cache, tree[1], code, paths, experiments, used, offline)
    for measurement in experiments["measurements"]:
        if measurement["epoch_time"] != UNKNOWN:
            hardware["training_time"].append(
                dict(value=measurement["epoch_time"], evidence=measurement["evidence"])
            )
    if "promise" in signals and signals["promise"]["type"] == "README" and code["training"] == "yes":
        status = "官方代码部分公开"
    elif "promise" in signals and signals["promise"]["type"] == "README":
        status = "作者承诺公开但尚未确认"
    elif code["accessible"] == "yes" and (code.get("source_visible") or code["training"] == "yes"):
        status = "官方代码已公开"
    elif code["accessible"] == "yes":
        status = (
            "官方代码部分公开"
            if re.search(r"(?:only inference|partial release|training code coming soon)", readme, re.I)
            else "官方仓库可访问，代码待核"
        )
    elif "closed" in signals:
        status = "作者明确未公开"
    elif "promise" in signals:
        status = "作者承诺公开但尚未确认"
    elif "third_party" in signals:
        status = "仅发现第三方复现"
    else:
        status = "未找到或未知"
    if code["attribution"] == "第三方复现":
        status = "仅发现第三方复现"
    elif code["attribution"] in ("仅数据集仓库", "高可信候选"):
        status = "未找到或未知"
    code["status"] = status
    known = bool(used) and all(d["availability"] == "public_verified" for d in used.values())
    if known:
        for kind, url, page, text in docs:
            text = re.sub(r"\bETT([hm])1/2", r"ETT\g<1>1, ETT\g<1>2", text)
            m = re.search(
                r"\b(?:we (?:experiment on|use|evaluate on|conduct experiments on)|experiments on)\s+(two|three|four|five|six|seven|eight|nine|ten|\d+)\s+[^.;]{0,75}?(?:datasets?|benchmarks?)[^.;]{0,175}",
                text,
                re.I,
            )
            if m:
                counts = dict(zip("two three four five six seven eight nine ten".split(), range(2, 11)))
                size = counts.get(m[1].lower(), m[1])
                if int(size) == len(used) and all(DATA[k].search(m[0]) for k in used):
                    signals["main_list"] = evidence(kind, url, page, text, m)
                    break
            single = re.search(
                r"(?:only (?:dataset|benchmark) (?:is|was)|we (?:only |exclusively )(?:use|evaluate on)|we use (?:a )?single dataset)[ :]+([^.;]{1,65})",
                text,
                re.I,
            )
            if (
                len(used) == 1
                and single
                and DATA[next(iter(used))].search(single[1])
                and not re.search(r"\band\b|,", single[1])
            ):
                signals["main_list"] = evidence(kind, url, page, text, single)
                break
    main_public = bool(
        "main_list" in signals and not {"private", "application", "industrial"} & signals.keys()
    )

    assessment = evaluate(code, used, signals, hardware, main_public)
    linked = any(cfg["dataset"] in assessment["public_experiments"] for cfg in experiments["configurations"])
    if assessment["grade"] == "A" and not linked:
        assessment["obstacles"].append("入口与公开基准的参数映射待核")
    if "test_selection" in experiments["notices"]:
        assessment["obstacles"].append("默认在测试集选参，需验证集重选")
    if any(m["fallback"] != UNKNOWN for m in experiments.get("models", [])):
        assessment["obstacles"].append("教师模型加载失败可能改用替代预测，需核实权重加载日志")
    if "missing_module" in experiments["notices"]:
        assessment["obstacles"].append("仓库树缺少入口依赖的同包模块，需补齐后运行")
        if assessment["grade"] == "A":
            assessment.update(grade="B", category="值得进一步调查")
    for cfg in experiments["configurations"]:
        check = cfg.get("inputs", {})
        if check.get("missing"):
            issue = cfg["dataset"] + " 需转换或补齐 " + ", ".join(check["missing"])
            if issue not in assessment["obstacles"]:
                assessment["obstacles"].append(issue)
    if "checkpoint" in experiments["notices"] or experiments.get("models"):
        assessment["obstacles"].append("预训练权重可用性待核")
    return dict(
        doi=p["doi"],
        title=p["title"],
        zh=p.get("zh"),
        url=docs[0][1],
        checked=checked,
        fulltext={k: v for k, v in full.items() if k != "pages"},
        code=code,
        datasets=list(used.values()),
        mentions={k: v for k, v in mentions.items() if k not in used},
        main_public="yes" if main_public else UNKNOWN,
        signals=signals,
        hardware={k: v or UNKNOWN for k, v in hardware.items()},
        experiments=experiments,
        **assessment,
    )


def tree_files(cache, link, offline):
    if not re.fullmatch(r"https://github\.com/[\w.-]+/[\w.-]+", link):
        return [], None
    url = "https://api.github.com/repos/" + urlsplit(link).path.strip("/") + "/git/trees/HEAD?recursive=1"
    if offline and not cache.available(url):
        return [], None
    try:
        result = json.loads(cache.get(url) or "{}")
    except ValueError:
        return [], None
    return [x["path"] for x in result.get("tree", []) if x["type"] == "blob"], url


def values(row, key):
    data = row["hardware"][key]
    return [] if data == UNKNOWN else [v["value"] for v in data]


def join(items):
    return " | ".join(items) or UNKNOWN


def names(row):
    return join(d["name"] for d in row["datasets"])


def spreadsheet(r):
    code = r["code"]
    deps = code["dependencies"]
    return {
        "论文标题": r["title"],
        "中文标题": r["zh"],
        "DOI": r["doi"],
        "论文原文链接": r["url"],
        "公开全文获取状态": r["fulltext"]["status"],
        "全文地址": r["fulltext"].get("url", UNKNOWN),
        "官方代码地址": code["url"] if code["attribution"] in ("官方双向确认", "作者明确提供") else UNKNOWN,
        "代码归属": code["attribution"],
        "分类": r["grade"],
        "配置数": len(r["experiments"]["configurations"]),
        "输入核查": join(
            dict.fromkeys(
                x["dataset"] + " " + x.get("inputs", {}).get("status", UNKNOWN)
                for x in r["experiments"]["configurations"]
            )
        ),
        "权重来源": join(x["weights"] for x in r["experiments"].get("models", [])),
        "按实验报告的显存": join(
            f"{x['dataset']} @ {x['horizon']} · {x['memory']}" for x in r["experiments"]["measurements"]
        ),
        "权重与实验提示": join(r["experiments"]["notices"].keys()),
        "数据条件": r["dimensions"]["data"],
        "算力条件": r["dimensions"]["compute"],
        "代码公开状态": code["status"],
        "训练脚本状态": code["training"],
        "评估脚本": code["evaluation"],
        "依赖文件状态": "已发现" if deps["status"] == "yes" else UNKNOWN,
        "依赖文件路径": join(deps["paths"]),
        "已提取依赖数量": len(deps["packages"]) if "packages" in deps else UNKNOWN,
        "许可证文件": code["license"],
        "数据集名称": names(r),
        "数据可获得性": join(d["name"] + " " + d["availability"] for d in r["datasets"]),
        "主要数据公开": r["main_public"],
        "私有数据线索": "yes" if "private" in r["signals"] else UNKNOWN,
        "申请线索": "yes" if "application" in r["signals"] else UNKNOWN,
        **{
            label: join(values(r, key))
            for label, key in [
                ("GPU型号", "gpu"),
                ("GPU数量", "gpu_count"),
                ("显存信息", "vram"),
                ("实际显存占用", "memory_used"),
                ("训练时间", "training_time"),
                ("推理时间", "inference_time"),
                ("训练显存", "training_memory"),
                ("推理显存", "inference_memory"),
                ("模型显存", "model_memory"),
                ("峰值显存", "peak_memory"),
                ("参数量", "parameters"),
                ("批量", "batch_size"),
                ("轮数", "epochs"),
                ("GPU Hours", "gpu_hours"),
                ("CPU", "cpu"),
                ("内存", "ram"),
                ("软件", "software"),
                ("最低要求", "minimum"),
            ]
        },
        "复现条件": r["category"],
        "主要障碍": join(r["obstacles"]),
        "证据可信度": r["confidence"],
        "核查日期": r["checked"],
    }


def export(rows, folder):
    save(folder / "results.json", rows)
    save_csv(folder / "results.csv", map(spreadsheet, rows), spreadsheet(rows[0]).keys())


def main():
    started = time.monotonic()
    cli = argparse.ArgumentParser()
    cli.add_argument("--package", action="store_true")
    cli.add_argument("--snapshot", action="store_true")
    cli.add_argument("--collection", default="kdd-2026")
    cli.add_argument("--subject", default="tf")
    cli.add_argument("--limit", type=int)
    cli.add_argument("--enrich", action="store_true")
    cli.add_argument("--somef", type=Path, help="Path to a configured somef_core executable")
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--retry-failed", action="store_true")
    mode.add_argument("--offline", action="store_true")
    args = cli.parse_args()
    label = args.collection + "-" + args.subject
    if not re.fullmatch("[a-z0-9-]+", label) or (args.limit is not None and args.limit < 1):
        cli.error("Expected a positive limit and simple catalog keys")
    all_rows = papers(args.collection, args.subject)
    selected = all_rows[: args.limit]
    try:
        folder = runtime_home() / "reproducibility" / label
    except ValueError as exc:
        cli.error(str(exc))
    if args.snapshot and (not args.offline or args.limit or (folder / "offline.json").exists()):
        cli.error("Snapshot requires full offline mode and no existing offline.json")
    if args.package and (args.limit or not (folder / "baseline-a4" / "results.json").exists()):
        cli.error("Review ZIP requires a full run and baseline-a4/results.json")
    root = folder / "cache"
    cache = Cache(root, False) if args.offline else acquire(selected, folder, args.retry_failed, args.enrich)
    sources = Cache(root / "sources", args.retry_failed)
    trees = Cache(root / "trees", args.retry_failed)
    public = mirrors(sources, args.offline)
    original_datasets(sources, public, args.offline)
    readmes = Cache(root / "readmes", args.retry_failed)
    result = []
    for p in selected:
        path = root / (hashlib.sha256(p["doi"].encode()).hexdigest() + ".json")
        if not path.exists():
            cli.error("Missing cache for " + p["doi"])
        full = json.loads(path.read_bytes())
        if full["status"] != "ok" and path.with_suffix(".oa.json").exists():
            full = json.loads(path.with_suffix(".oa.json").read_bytes())
        full.setdefault("version", "preprint" if "arxiv.org/" in full.get("url", "") else UNKNOWN)
        link = official(p, full)[0]
        raw = cache.get(link) if cache.available(link) else b""
        tree = tree_files(trees, link, args.offline)
        checked = full.get("checked") or cache.log.get(full.get("url"), {}).get(
            "date", date.today().isoformat()
        )
        row = analyze(
            p,
            full,
            raw,
            public,
            checked,
            tree,
            citation_files(trees, link, tree[0], args.offline),
            trees,
            args.offline,
            read_repository(readmes, link, tree[0], args.offline, args.somef),
        )
        row["fulltext"]["checks"] = {
            url: cache.log[url] for url in (full.get("match"), full.get("url")) if url in cache.log
        }
        row["code"]["checks"] = {
            url: store.log[url] for url, store in [(link, cache), (tree[1], trees)] if url in store.log
        }
        result.append(row)
    out = folder if len(selected) == len(all_rows) else folder / f"sample-{len(selected)}"
    out.mkdir(exist_ok=True)
    result = json.loads(
        re.sub(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}", "[redacted]", json.dumps(result, ensure_ascii=False))
    )
    if args.snapshot:
        save(folder / "offline.json", result)
    export(result, out)

    report(
        result,
        folder,
        [cache.log, sources.log, trees.log, readmes.log],
        time.monotonic() - started,
        label,
        out,
    )
    if args.package:
        package(out)
    print("Exported", len(result), "papers")


if __name__ == "__main__":
    if sys.argv[1:] == ["--parse-stdin"]:
        output = json.dumps(extract_pages(sys.stdin.buffer.read()), ensure_ascii=False)
        sys.stdout.buffer.write(output.encode("utf8", "replace"))
    else:
        main()
