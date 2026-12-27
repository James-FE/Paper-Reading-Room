"""Local, read-only paper audit. No model calls or execution of downloaded code."""

import argparse
import csv
import hashlib
import html
import io
import json
import logging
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

ROOT = Path(__file__).resolve().parents[3]
UNKNOWN = "unknown"
logging.getLogger("pypdf").setLevel(logging.ERROR)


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
        if urlsplit(url).scheme != "https" or host not in {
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
            proc = subprocess.run(
                [sys.executable, "-B", str(Path(__file__).resolve()), "--parse-stdin"],
                input=raw,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=90,
            )
            if proc.returncode:
                reasons.append("PDF parse failed")
                continue
            pages = json.loads(proc.stdout)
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
    r"\b(?:our (?:source |project )?(?:code|implementation|repository)|(?:source |the )?code (?:is |and |can |available|at|has |are |for (?:our|this) )|code\s*:|we (?:release|provide|publish|open.source)|implementation (?:is |can |available)|official implementation)",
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


def acquire(rows, folder, retry=False):
    cache = Cache(folder / "cache", retry)
    start = time.monotonic()
    clock = cache.folder / "elapsed"
    elapsed = float(clock.read_text()) if clock.exists() else 0
    for i, p in enumerate(rows, 1):
        path = cache.folder / (hashlib.sha256(p["doi"].encode()).hexdigest() + ".json")
        full = json.loads(path.read_bytes()) if path.exists() else None
        if not full or (retry and full["status"] != "ok"):
            full = fulltext(p, cache)
            full["checked"] = date.today().isoformat()
            save(path, full)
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
    "Electricity": r"Electricity(?![- ]Price)|ECL",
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
    "gpu": r"\b" + GPU + r"\b",
    "gpu_count": r"(?<![.\d])\b(single|one|two|four|eight|\d{1,2})\s*(?:[x×]\s*)?(?:NVIDIA\s*)?(?:Tesla\s*)?(?:"
    + GPU
    + r"|GPUs?(?![- ](?:hours?|temperature|memory|utilization|power|usage|time|days?)))\b",
    "vram": GPU + r"[\s,(/-]*(?:GPUs?\s*)?(?:with\s*)?(\d{1,3}\s*G(?:i)?B)\b",
    "memory_used": r"GPU Memory\s*[<≤]\s*\d+\s*Gi?B usage|(?:peak (?:GPU )?memory (?:usage|consumption)|uses? (?:only )?)\s*(?:of|is|:)?\s*\d+(?:\.\d+)?\s*Gi?B(?: of GPU memory)?",
    "training_time": r"\b(?:training (?:time(?: of [\w-]+ is (?:therefore )?)?|takes?|requires?)|trained (?:for|in)|to train (?:for|in))\s*(?:(?:of|is|was|about|approximately|only|around|roughly|≈|:)\s*){0,3}\d+(?:\.\d+)?(?:[–-]\d+(?:\.\d+)?)?\s*(?:seconds?|minutes?|hours?|days?|hrs?|mins?|[hms])\b(?: per (?:epoch|step|iteration|model))?",
    "gpu_hours": r"\b\d+(?:\.\d+)?\s*GPU[- ]hours?\b",
    "cpu": r"\b(?:Intel (?:Xeon|Core)|AMD (?:EPYC|Ryzen))[\w ()-]{0,24}",
    "ram": r"\b\d+\s*Gi?B (?:of )?(?:system )?RAM\b",
    "software": r"\b(?:PyTorch|TensorFlow|CUDA|Python|JAX|Keras)(?:\s*v?\d+(?:\.\d+){1,3})?\b",
    "commercial_api": r"\b(?:we (?:use|call|query)|requires?) (?:the )?(?:OpenAI|GPT-4\w*|Claude|Gemini) API\b",
    "special_hardware": r"\b(?:we use|run on|requires?) (?:a |an )?(?:TPU|FPGA|ASIC)\b",
    "minimum": r"\b(?:minimum|required|requires at least) [^.;]{0,28}\d+\s*Gi?B (?:of )?(?:VRAM|GPU memory)\b",
}


def repo_info(link, raw, claim, tree=([], None)):
    fields = "accessible readme training evaluation dependencies preprocessing weights license instructions".split()
    code = dict.fromkeys(fields, UNKNOWN)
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
        "training": r"train(?:ing)?(?:[_-][\w.-]+)?\.(?:py|sh)",
        "evaluation": r"(?:eval(?:uate)?|test)(?:[_-][\w.-]+)?\.(?:py|sh)",
        "dependencies": r"(?:requirements.*\.txt|environment\.ya?ml|pyproject.toml|setup.py|Pipfile)",
        "preprocessing": r"(?:preprocess|prepare_data|process_data)[\w.-]*\.(?:py|sh)",
        "license": r"licen[cs]e(?:\.\w+)?",
        "weights": r".+\.(?:pth|ckpt|safetensors)",
    }.items():
        match = next(
            (
                s
                for s in sorted(paths)
                if re.fullmatch(pattern, s.split("/")[-1], re.I)
                and (field not in ("license", "readme") or "/" not in s)
            ),
            None,
        )
        if match:
            mark(field, match, source=api if match in files else link)
    for field, pattern in {
        "training": r"(?:train(?:ing)?\b.{0,65}(?:python|bash|sh) [\w./-]+\.(?:py|sh)|(?:python|bash|sh) [\w./-]*(?:train[\w.-]*\.(?:py|sh)|\.py.{0,50}--is_training 1))",
        "evaluation": r"(?:eval(?:uation)?|testing)\b.{0,60}(?:python|bash|sh) [\w./-]+\.(?:py|sh)",
        "weights": r"download (?:the )?(?:pre.?trained (?:weights|models)|checkpoints)",
        "instructions": r"(?:download (?:the )?(?:data|dataset)|datasets? (?:are |is )?available (?:at|here|from))",
    }.items():
        m = re.search(pattern, readme, re.I)
        if m and code[field] == UNKNOWN:
            if field in ("training", "evaluation"):
                target = re.search(r"[\w./-]+\.(?:py|sh)\b", m[0])
                actual = next(
                    (s for s in sorted(paths) if target and s.split("/")[-1] == target[0].split("/")[-1]),
                    None,
                )
                if not actual or re.search("planned commands|code will be released", readme, re.I):
                    continue
                mark(field, actual, "inferred", api if actual in files else link)
                code["evidence"][field]["command"] = m[0]
            else:
                mark(field, m[0], "inferred")
    code["source_visible"] = any(re.search(r"\.(?:py|sh|ipynb|jl|cpp)$", s) for s in paths)
    return code, readme


def analyze(p, full, raw, public, checked, tree=([], None)):
    link, claim = official(p, full)
    code, readme = repo_info(link, raw, claim, tree)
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
                    if m[0].islower() or re.search(
                        r"(?:traffic|solar|wind|electricity|weather) (?:flow|power|forecast|predict|speed|demand|consumption|condition)",
                        nearby,
                        re.I,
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
                if context or table:
                    used[key] = dict(
                        name=key,
                        evidence=cite(m),
                        availability="public mirror" if key in public else UNKNOWN,
                        source=public.get(key),
                        application=UNKNOWN,
                    )
                else:
                    mentions.setdefault(key, cite(m))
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
    code["status"] = status
    known = bool(used) and all(k in public for k in used)
    # Require an explicit experiment list matching the independent mirror inventory.
    if known and len(used) >= 2:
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
    main_public = bool(
        "main_list" in signals and not {"private", "application", "industrial"} & signals.keys()
    )
    obstacles = []
    if "private" in signals:
        obstacles.append("私有数据")
    if "closed" in signals and code["accessible"] != "yes":
        obstacles.append("作者明确未公开代码")
    if obstacles:
        category = "存在明确障碍"
    else:
        if status != "官方代码已公开":
            obstacles.append("代码待核")
        if code["training"] != "yes":
            obstacles.append("训练入口待核")
        if "industrial" in signals:
            obstacles.append("工业数据授权待核")
        if not main_public:
            obstacles.append("主要数据开放性待核")
        if hardware["commercial_api"] or hardware["special_hardware"] or hardware["minimum"]:
            obstacles.append("资源要求待核")
        if any(int(x["value"]) > 1 for x in hardware["gpu_count"]):
            obstacles.append("多卡实验待核")
        if (
            hardware["vram"]
            and hardware["vram"] != UNKNOWN
            and any(int(re.match(r"\d+", x["value"])[0]) >= 48 for x in hardware["vram"])
        ):
            obstacles.append("大显存实验待核")
        if not obstacles:
            category = "优先调查"
        elif used or code["accessible"] == "yes" or "public" in signals:
            category = "部分具备条件"
        else:
            category = "信息不足"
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
        category=category,
        obstacles=obstacles,
        confidence="unknown" if category == "信息不足" else "inferred",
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
    return {
        "论文标题": r["title"],
        "中文标题": r["zh"],
        "DOI": r["doi"],
        "论文原文链接": r["url"],
        "公开全文获取状态": r["fulltext"]["status"],
        "全文地址": r["fulltext"].get("url", UNKNOWN),
        "官方代码地址": code["url"],
        "代码公开状态": code["status"],
        "训练脚本状态": code["training"],
        "评估脚本": code["evaluation"],
        "依赖文件": code["dependencies"],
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


def distribution(items):
    return "、".join(f"{k} × {n}" for k, n in Counter(items).most_common()) or "无"


def report(rows, folder, logs, elapsed, label, out):
    n = len(rows)
    candidate = [r for r in rows if r["category"] == "优先调查"]
    counts = {
        "总论文数": n,
        "成功获取公开全文": sum(r["fulltext"]["status"] == "ok" for r in rows),
        "找到作者代码链接": sum(r["code"]["url"] != UNKNOWN for r in rows),
        "找到官方代码（公开或部分公开）": sum(
            r["code"]["status"] in ("官方代码已公开", "官方代码部分公开") for r in rows
        ),
        "找到训练脚本": sum(r["code"]["training"] == "yes" for r in rows),
        "识别出数据集": sum(bool(r["datasets"]) for r in rows),
        "确认主要数据公开（具名清单与公开镜像对应）": sum(r["main_public"] == "yes" for r in rows),
        "提取到 GPU 型号": sum(bool(values(r, "gpu")) for r in rows),
        "提取到训练时间": sum(bool(values(r, "training_time")) for r in rows),
        "适合优先调查": len(candidate),
        "存在明确复现障碍": sum(r["category"] == "存在明确障碍" for r in rows),
    }
    lines = [
        f"# {label} 复现条件试验",
        "",
        f"生成日期 {date.today()}。以去重 DOI 为分母。unknown 表示证据不足。",
        "",
        "|统计项目|数量|占比|",
        "|---|---:|---:|",
    ]
    lines.extend(f"|{key}|{v}|{v / n:.1%}|" for key, v in counts.items())
    lines += [
        "",
        "## 来源和失败原因",
        "",
        f"本地目录 {n}/{n}。以下是缓存中各来源独立 URL 的最终请求状态，包含试跑。HTTP 成功仍可能无匹配。",
        "",
        "|来源|成功 / 总数|成功率|失败原因|",
        "|---|---:|---:|---|",
    ]
    hosts = {}
    for log in logs:
        for url, entry in log.items():
            hosts.setdefault(urlsplit(url).hostname, []).append(entry["status"])
    for host, attempts in hosts.items():
        ok = attempts.count("ok")
        lines.append(
            f"|{host}|{ok}/{len(attempts)}|{ok / len(attempts):.1%}|{distribution(x for x in attempts if x != 'ok')}|"
        )
    files = [f for f in (folder / "cache").rglob("*") if f.is_file()]
    downloads = [f for f in files if f.suffix in (".bin", ".pdf")]
    lines += [
        "",
        "全文匹配与解析结果为 " + distribution(r["fulltext"]["status"] for r in rows) + "。",
        "代码状态为 " + distribution(r["code"]["status"] for r in rows) + "。",
        "复现分类为 " + distribution(r["category"] for r in rows) + "。",
        "",
        "## 数据与算力",
        "",
        "按论文去重，同一论文可能计入多组。",
        "",
        "- 数据集（含推断） " + distribution(d["name"] for r in rows for d in r["datasets"]),
        "- GPU 型号 " + distribution(x for r in rows for x in values(r, "gpu")),
        "- GPU 数量 " + distribution(x for r in rows for x in values(r, "gpu_count")),
        "- 显存容量 " + distribution(x for r in rows for x in values(r, "vram")),
        "- 私有数据线索 " + str(sum("private" in r["signals"] for r in rows)) + " 篇。",
        "",
        "## 成本与局限",
        "",
        f"累计采集与解析耗时约 {elapsed:.1f} 秒。缓存下载文件 {len(downloads)} 个，其中 PDF {sum(f.suffix == '.pdf' for f in downloads)} 个。"
        f"下载文件 {sum(f.stat().st_size for f in downloads) / 2**20:.2f} MiB，含解析文本等缓存共 {sum(f.stat().st_size for f in files) / 2**20:.2f} MiB。",
        "程序未调用付费 API 或大语言模型，模型 Token 为 0。未运行训练、下载权重或训练集。",
        "",
        "全文采用标题和作者或 DOI 交叉匹配，再核对首页。预印本可能与会议版本不同。严格匹配可能遗漏改题、非文本 PDF 及断行链接。"
        "仓库检查只读首页与文件树。训练入口基于文件名或命令与文件的对应关系，无法证明完整性。"
        "作者实验设备不代表最低要求。正则可能混入对照实验或遗漏表格，数量与型号须回看同页。",
        "",
        "数据集需有实验上下文、结果表或运行参数。主要数据公开要求作者列明的实验集数量与具名列表匹配，每项都有无需登录的公开文件目录证据。"
        "这是对公开基准的规则推断，未验证作者划分、预处理、附加数据或实际下载。"
        "优先调查还要求代码公开、有训练入口，且未命中多卡、大显存等资源提醒。",
        "",
        "## 人工抽查",
        "",
    ]
    notes = out / "review.md"
    lines.append(
        notes.read_text(encoding="utf-8-sig") if notes.exists() else "未开展人工抽查，暂不建议直接扩展。"
    )
    lines += ["", "## 优先调查候选（最多 10 篇）", ""]
    if not candidate:
        lines.append("暂无满足全部条件的候选。")
    for r in candidate[:10]:
        lines += [
            f"- [{r['title']}]({r['url']}) · [代码]({r['code']['url']}) · {names(r)} · GPU {join(values(r, 'gpu'))}，数量 {join(values(r, 'gpu_count'))}，显存 {join(values(r, 'vram'))}。"
            "有训练入口和公开基准线索。仍需核对划分、依赖版本、所需显存及训练预算。"
        ]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def export(rows, folder):
    save(folder / "results.json", rows)
    with (folder / "results.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(spreadsheet(rows[0]))
        for r in rows:
            writer.writerow(
                [
                    "'" + v if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@")) else v
                    for v in spreadsheet(r).values()
                ]
            )


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("--collection", default="kdd-2026")
    cli.add_argument("--subject", default="tf")
    cli.add_argument("--limit", type=int)
    mode = cli.add_mutually_exclusive_group()
    mode.add_argument("--retry-failed", action="store_true")
    mode.add_argument("--offline", action="store_true")
    args = cli.parse_args()
    label = args.collection + "-" + args.subject
    if not re.fullmatch("[a-z0-9-]+", label) or (args.limit is not None and args.limit < 1):
        cli.error("Expected a positive limit and simple catalog keys")
    all_rows = papers(args.collection, args.subject)
    selected = all_rows[: args.limit]
    folder = ROOT / "private" / "reproducibility" / label
    root = folder / "cache"
    cache = Cache(root, False) if args.offline else acquire(selected, folder, args.retry_failed)
    start = time.monotonic()
    sources = Cache(root / "sources", args.retry_failed)
    trees = Cache(root / "trees", args.retry_failed)
    public = mirrors(sources, args.offline)
    result = []
    for p in selected:
        path = root / (hashlib.sha256(p["doi"].encode()).hexdigest() + ".json")
        if not path.exists():
            cli.error("Missing cache for " + p["doi"])
        full = json.loads(path.read_bytes())
        link = official(p, full)[0]
        raw = cache.get(link) if cache.available(link) else b""
        tree = tree_files(trees, link, args.offline)
        checked = full.get("checked") or cache.log.get(full.get("url"), {}).get(
            "date", date.today().isoformat()
        )
        row = analyze(p, full, raw, public, checked, tree)
        row["fulltext"]["checks"] = {
            url: cache.log[url] for url in (full.get("match"), full.get("url")) if url in cache.log
        }
        row["code"]["checks"] = {
            url: store.log[url] for url, store in [(link, cache), (tree[1], trees)] if url in store.log
        }
        result.append(row)
    out = folder if len(selected) == len(all_rows) else folder / f"sample-{len(selected)}"
    out.mkdir(exist_ok=True)
    export(result, out)
    clock = root / "elapsed"
    elapsed = float(clock.read_text()) + time.monotonic() - start
    if not args.offline:
        clock.write_text(str(elapsed))
    report(result, folder, [cache.log, sources.log, trees.log], elapsed, label, out)
    print("Exported", len(result), "papers")


if __name__ == "__main__":
    if sys.argv[1:] == ["--parse-stdin"]:
        output = json.dumps(extract_pages(sys.stdin.buffer.read()), ensure_ascii=False)
        sys.stdout.buffer.write(output.encode("utf8", "replace"))
    else:
        main()
