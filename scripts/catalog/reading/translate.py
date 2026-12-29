"""Offline only. Adapted from Academic Radar Stage3 m3_dossier (fd947da)."""
import argparse
import hashlib
import json
import os
import re
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPException
from pathlib import Path

from terms import TERMS


HERE = Path(__file__).resolve().parent
APP = HERE.parents[2] / "app"
HOME = Path(os.environ.get("PAPER_TOOLKIT_HOME", Path.home() / "Paper-Toolkit"))
MODEL = "HY-MT1.5-7B-FP8"
PROMPT_ID = "zh_reading_paragraph_v2"
TEMP = 0.2
LIMIT = 3200


def sha(data):
    return hashlib.sha256(data if isinstance(data, bytes) else data.encode()).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def _translation_system_prompt():
    return "\n".join([
        f"Prompt ID: {PROMPT_ID}",
        "Translate into natural academic Chinese for cognitive science researchers.",
        "Preserve method names, model names, dataset names, benchmarks, and metrics in English.",
        "Translate faithfully.", "Do not add facts.", "Do not explain.", "Do not summarize.",
        "Preserve negation, uncertainty, experimental conditions, hedging, and limitations.",
        "Keep citations, author names, years, numbers, percentages, formulas, variable names, "
        "statistics, condition labels and acronyms intact. Keep one paragraph.",
        "Do not say 值得做, 推荐, 蓝海, 最有价值, or make publishability claims.",
        "Use these terms only where context fits: " + encode(TERMS),
        "Output translation only.",
    ])


def payload(text, preserve=False):
    user = f"请将下面的学术段落完整翻译为中文。保留原文的英文缩写、作者和年份引用、模型与数据集名、公式和数字，不要删减或解释。仅输出译文：\n\n{text}"
    if preserve:
        keys = sorted(set(re.findall(r"\b[A-Z]{2,}(?:-\d+)?s?\b", text)))
        glossary = "\n".join(k + " 翻译成 " + k for k in keys)
        user = f"参考下面的翻译：\n{glossary}\n\n将以下文本翻译为中文，注意只需要输出翻译后的结果，不要额外解释：\n\n{text}"
    return {
        "model": MODEL,
        "messages": [
            {"role": "system", "content": _translation_system_prompt()},
            {"role": "user", "content": user},
        ],
        "temperature": TEMP,
        "max_tokens": min(4096, max(256, len(text) + 160)),
    }


def cache_key(text, preserve=False):
    material = dict(source_hash=sha(text), source_type="paragraph", translator_model=MODEL,
                    translator_prompt_id=PROMPT_ID, settings=payload(""), limit=LIMIT)
    if preserve:
        material.update(settings=payload(text, True), translator_prompt_id=PROMPT_ID + "_abbr")
    return sha(encode(material))


def local(data=None, timeout=180):
    # Direct loopback socket. No proxy, redirects, credentials or provider fallback.
    conn = HTTPConnection("127.0.0.1", 8001, timeout=timeout)
    try:
        if data is None:
            conn.request("GET", "/v1/models")
        else:
            conn.request("POST", "/v1/chat/completions", encode(data).encode(),
                         {"Content-Type": "application/json"})
        res = conn.getresponse()
        if res.status != 200:
            raise OSError(f"HTTP {res.status}")
        return json.loads(res.read())
    finally:
        conn.close()


def health():
    if not any(m["id"] == MODEL for m in local(timeout=10)["data"]):
        raise ValueError("Unexpected local model")


def chunks(text, limit=LIMIT):
    while len(text) > limit:
        cuts = list(re.finditer(r"(?<=[.!?])\s+", text[:limit]))
        end = cuts[-1].end() if cuts else text.rfind(" ", 0, limit)
        if end < 1:
            raise ValueError("No safe split")
        yield text[:end].strip()
        text = text[end:].strip()
    yield text


def translate(text, timeout, retries, call=local, repair=False, preserve=False):
    attempts = 0
    result = []
    start = time.monotonic()
    try:
        for part in chunks(text, 650 if repair else LIMIT):
            for attempt in range(retries + 1):
                attempts += 1
                try:
                    choice = call(payload(part, preserve), timeout)["choices"][0]
                    zh = choice["message"]["content"].strip()
                    if not zh or choice["finish_reason"] != "stop":
                        raise ValueError("Empty or truncated")
                    result.append(zh)
                    break
                except (OSError, HTTPException, ValueError, KeyError, IndexError, TypeError, AttributeError):
                    if attempt == retries:
                        raise
                    time.sleep(1)
        zh = "".join(result)
        error = None
    except Exception as exc:
        error = type(exc).__name__
        zh = ""
    return dict(source_hash=sha(text), translation_hash=sha(zh), zh=zh, error=error,
                translator_model=MODEL, translator_prompt_id=PROMPT_ID + ("_abbr" if preserve else ""), cache_key=cache_key(text, preserve),
                translated_at=datetime.now(timezone.utc).isoformat(), attempts=attempts,
                chunk_limit=650 if repair else LIMIT, seconds=round(time.monotonic()-start, 3))


def sources(root):
    edition = json.loads((APP / "reading-index.js").read_text(encoding="utf8").removeprefix("export default "))
    for paper, item in edition["papers"].items():
        for s in item.get("sections", []):
            if not s.get("hash") or s["kind"] not in ("intro", "conclusion"):
                continue
            if s["license"] not in ("cc-by", "https://creativecommons.org/licenses/by/4.0/"):
                continue
            raw = (root / (s["hash"] + ".json")).read_bytes()
            b = json.loads(raw)
            section = paper + "/" + s["kind"]
            if (sha(raw) != s["hash"] or b["paperId"] != paper or b["id"] != section
                    or sha("\n\n".join(b["paragraphs"])) != b["fingerprint"]):
                raise ValueError(section)
            seen = Counter()
            for text in b["paragraphs"]:
                h = sha(text)
                seen[h] += 1
                yield dict(paperId=paper, sectionId=section, paragraphId=f"{h}-{seen[h]}",
                           body=s["hash"], source_hash=h, text=text)


def atomic(path, text):
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(text.encode())
    tmp.replace(path)


def cached(path, text, preserve=False):
    try:
        r = json.loads(path.read_bytes())
        if (r["translator_prompt_id"] == PROMPT_ID + ("_abbr" if preserve else "")
                and r["cache_key"] == cache_key(text, preserve) and r["translator_model"] == MODEL and r["source_hash"] == sha(text)
                and isinstance(r["zh"], str) and isinstance(r["translated_at"], str) and r["translation_hash"] == sha(r["zh"]) and r["zh"] and not r["error"]):
            return r
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass


def run(rows, out, args):
    start = time.monotonic()
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    queue = {}
    hits = requests = 0
    for r in rows:
        text = r["text"]
        path = cache / (cache_key(text) + ".json")
        if ((args.paper and r["paperId"] not in args.paper)
                or (args.section and args.section != r["sectionId"])):
            continue
        hit = cached(path, text)
        if args.preserve:
            if hit and "abbreviation" in quality(text, hit["zh"]):
                extra = cache / (cache_key(text, True) + ".json")
                if not cached(extra, text, True):
                    queue[extra] = text
            continue
        if args.repair:
            if (hit and RISK.intersection(quality(text, hit["zh"]))
                    and not cached(path.with_suffix(".repair"), text)):
                queue[path] = text
            continue
        if not args.force and hit:
            hits += 1
        elif not args.failed or path.with_suffix(".failed").exists():
            queue[path] = text
    atomic(out / "queue.json", encode([p.stem for p in queue]))
    if queue and not args.offline:
        health()
        with ThreadPoolExecutor(max_workers=args.jobs) as pool:
            tasks = {pool.submit(translate, text, args.timeout, args.retries, repair=args.repair, preserve=args.preserve): path for path, text in queue.items()}
            for future in as_completed(tasks):
                path = tasks[future]
                record = future.result()
                requests += record["attempts"]
                if record["error"]:
                    path = path.with_suffix(".failed")
                if args.repair and not record["error"]:
                    atomic(path.with_suffix(".repair"), encode(record))
                if not args.repair or record["error"] or not RISK.intersection(quality(queue[path], record["zh"])):
                    atomic(path, encode(record))
                with (out / "history.jsonl").open("a", encoding="utf8") as log:
                    log.write(encode({k:v for k,v in record.items() if k != "zh"}) + "\n")
    stats = dict(hits=hits, queued=len(queue), requests=requests, concurrency=args.jobs,
                 elapsed=round(time.monotonic()-start, 2), at=datetime.now(timezone.utc).isoformat())
    with (out / "runs.jsonl").open("a", encoding="utf8") as log:
        log.write(encode(stats)+"\n")
    print(encode(stats))


def quality(text, zh):
    flags = []
    if not zh.strip() or not (re.search(r"[\u3400-\u9fff]", zh) or zh == text and re.fullmatch(r"[• ]*RQ\d+\.", text)):
        flags.append("empty")
    if re.search(r"</?[a-zA-Z][^>]*>|[\x00-\x1f\ufffd]|^(?:以下是|翻译结果|译文[:：]|Here is)", zh):
        flags.append("format")
    if re.search(r"值得做|蓝海|最有价值|推荐", zh) and not re.search(r"recommend|worth|most valuable", text, re.I):
        flags.append("judgment")
    if len(text) > 350 and len(re.findall(r"[.!?] +[A-Z]", text)) >= 6 and len(re.findall(r"[。！？]", zh)) <= 1:
        flags.append("omission")
    if not .14 < len(zh) / len(text) < 1.5:
        flags.append("length")
    if text.endswith((".", "?", "!")) and not re.search(r'[。！？.!?]["”）)]?$', zh):
        flags.append("ending")
    sentences = [s.strip() for s in re.split(r"[。！？]", zh) if len(s.strip()) > 15]
    if len(set(sentences)) != len(sentences) or re.search(r"(.{12,}?)\1\1", zh):
        flags.append("repeat")

    def numbers(s):
        s = re.sub(r"(?<=\d),(?=\d{3}\b)", "", s.replace("％", "%"))
        return Counter(re.findall(r"\d+(?:\.\d+)?%?", re.sub(r"(?<=\d)\s+%", "%", s)))

    if numbers(text) != numbers(zh):
        flags.append("numbers")
    if re.findall(r"(?:19|20)\d{2}[a-z]?", text) != re.findall(r"(?:19|20)\d{2}[a-z]?", zh):
        flags.append("years")
    for name in re.findall(r"\b([A-Z][a-zA-Z-]{2,})(?= (?:et al\.|&)|,? \(?(?:19|20)\d{2})", text):
        if name not in zh:
            flags.append("citation")
            break
    if any(k not in zh for k in re.findall(r"\b[A-Z]{2,}(?:-\d+)?s?\b", text)):
        flags.append("abbreviation")
    if any(k.lower() not in zh.lower() for k in re.findall(r"\b(?:[A-Z][a-z]+[A-Z][a-zA-Z]+|[A-Z]{2,}-?\d[\w-]*)\b", text)):
        flags.append("name")
    if any(re.search(r"\b"+re.escape(k)+r"s?\b", text, re.I) and v not in zh for k,v in TERMS.items()):
        flags.append("term")
    def stats(s):
        return Counter(re.findall(r"(?:[pFtNrβ]|η²)(?:[<>=≤≥]+)[−-]?[\d.]+",
                                  re.sub(r"\s", "", s.replace("＝","=").replace("＜","<"))))
    if stats(text) != stats(zh):
        flags.append("statistics")
    return flags


RISK = {"omission", "citation", "empty", "format", "judgment", "length", "ending", "repeat", "numbers", "years", "statistics"}


def binding(item):
    return tuple(item[k] for k in ("paperId", "sectionId", "paragraphId", "source_hash"))


def export(rows, out, publish=False):
    # Keep edits local to the reviewed occurrence, never the shared model cache.
    edits = {}
    path = out / "corrections.jsonl"
    if path.exists():
        for line in path.read_bytes().splitlines():
            edit = json.loads(line)
            key = binding(edit)
            if key in edits or sha(edit["zh"]) != edit["translation_hash"]:
                raise ValueError("Duplicate or damaged correction")
            edits[key] = edit
    audit, sections, pointers = [], {}, {}
    folder = out / "translations"
    folder.mkdir(exist_ok=True)
    for row in rows:
        text = row["text"]
        path = out / "cache" / (cache_key(text) + ".json")
        record = cached(path, text)
        extra = cached(path.parent / (cache_key(text, True) + ".json"), text, True)
        if record and extra and record["translated_at"] <= extra["translated_at"]:
            flags = quality(text, extra["zh"])
            if not RISK.intersection(flags) and "abbreviation" not in flags:
                record = extra
        edit = edits.get(binding(row))
        if record and edit and edit["machine_hash"] == record["translation_hash"]:
            record = {**record, **{k: edit[k] for k in (
                "zh", "translation_hash", "machine_hash", "editor", "revision", "reason"
            )}}
        if record:
            flags = quality(text, record["zh"])
            status = "review" if RISK.intersection(flags) else "ready"
        else:
            status = "failed" if path.with_suffix(".failed").exists() else "pending"
            flags = [status]
        data = {**(record or {}), **row, "quality_flags": flags, "status": status}
        data.pop("text")
        audit.append(data)
        section = sections.setdefault(row["body"], dict(id=row["sectionId"], paperId=row["paperId"],
                                                         source=row["body"], paragraphs={}))
        if status == "ready":
            section["paragraphs"][row["paragraphId"]] = record["zh"]
    for source, section in sections.items():
        if section["paragraphs"]:
            content = encode(section)
            pointers[source] = sha(content)
            atomic(folder / (sha(content)+".json"), content)
    atomic(out / "results.jsonl", "".join(encode(r)+"\n" for r in audit))
    print(dict(Counter(r["status"] for r in audit)), "sections", len(pointers))
    if publish:
        if any(r["status"] in ("failed", "pending") for r in audit):
            raise ValueError("Unfinished translations")
        atomic(APP / "translation-index.js", "export default " + json.dumps(pointers, sort_keys=True, indent=2)+"\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--health", action="store_true")
    parser.add_argument("--paper", action="append")
    parser.add_argument("--section")
    parser.add_argument("--jobs", type=int, choices=(1, 2, 3), default=1)
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--failed", action="store_true")
    parser.add_argument("--index", action="store_true", help="write reviewed hash pointers to app/")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--repair", action="store_true")
    modes.add_argument("--preserve", action="store_true")
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--timeout", type=int, default=180)
    parser.add_argument("--retries", type=int, choices=range(4), default=1)
    parser.add_argument("--bodies", type=Path, default=HOME / "reports/M1.9-C-dev/bodies")
    args = parser.parse_args()
    if args.health:
        health()
        print(MODEL, "OK")
        return
    rows = list(sources(args.bodies))
    out = HOME / "reports/M1.10-B"
    if out.resolve().is_relative_to(APP.parent):
        parser.error("Use an external PAPER_TOOLKIT_HOME")
    if not rows or args.timeout < 1:
        parser.error("Expected approved paragraphs and a positive timeout")
    if args.paper and set(args.paper) - {r["paperId"] for r in rows}:
        parser.error("Unknown paper")
    if args.section and args.section not in {r["sectionId"] for r in rows}:
        parser.error("Unknown section")
    if sum([args.failed, args.force, args.repair, args.preserve]) > 1:
        parser.error("Use only one retry mode")
    if args.force and not (args.paper or args.section):
        parser.error("Scope --force to a paper or section")
    run(rows, out, args)
    export(rows, out, args.index)


if __name__ == "__main__":
    main()
