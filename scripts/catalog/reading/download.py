"""Opt-in OpenAlex XML sampling. The persistent ledger limits this entire pilot, including retries."""

import json
import os
import re
import time
from xml.etree import ElementTree as ET


def atomic(file, data):
    if file.exists() and file.read_bytes() == data:
        return
    temp = file.with_suffix(file.suffix + ".tmp")
    temp.write_bytes(data)
    temp.replace(file)


def work_id(record):
    link = record["work"]
    if not re.fullmatch(r"https://openalex.org/W[0-9]+", link):
        raise ValueError("invalid work")
    return link.split("/")[-1]


def plan(rows, baseline, priorities, unusable=()):
    difficult = {p["paperId"] for p in baseline if p["status"] != "bounded"}
    sample = []
    for r in rows:
        for x in r["records"]:
            if not x["content"].get("grobid_xml"):
                continue
            if r["id"] in difficult:
                rank = 0
            elif r["id"] in priorities and not r["local_pdf"]:
                rank = 1
            elif r["id"] in priorities and r["id"] in unusable:
                files = [loc for loc in x["locations"] if loc.get("pdf")]
                if len(files) != 1 or files[0].get("license") != "cc-by":
                    continue
                rank = 1
            elif (
                not r["local_pdf"]
                and x["scope"] == "paper"
                and len([loc for loc in x["locations"] if loc.get("pdf")]) == 1
            ):
                rank = 2
            else:
                continue
            sample.append((rank, r["id"], work_id(x)))
            break
    return sorted(sample)


def download(rows, prior, priority, source, folder, retry=False):
    import requests

    token = os.environ.get("OPENALEX_API_KEY", "").strip()
    if not token:
        raise ValueError("OPENALEX_API_KEY is not set")
    ledger = folder / "cost.json"
    state = json.loads(ledger.read_bytes()) if ledger.exists() else {"attempts": []}
    attempts = state["attempts"]
    session = requests.Session()
    session.auth = lambda req: req
    session.headers.update({"Authorization": "Bearer " + token, "User-Agent": "PaperReadingRoom/1.9-C"})

    def record():
        atomic(ledger, json.dumps(state, indent=2).encode())

    def balance():
        r = session.get("https://api.openalex.org/rate-limit", allow_redirects=False, timeout=25)
        if r.status_code != 200:
            raise ValueError("balance unavailable")
        info = r.json()["rate_limit"]
        return {k: float(info[k]) for k in ("daily_budget_usd", "daily_remaining_usd", "daily_used_usd")}

    try:
        manifest = folder / "reading-index.js"
        entries = (
            json.loads(manifest.read_text("utf8").removeprefix("export default "))["papers"]
            if manifest.exists()
            else {}
        )
        missing = {
            pid
            for pid in priority
            if pid in entries
            and any(
                s.get("reason") == "quality" and s["kind"] == "intro" for s in entries[pid].get("sections", [])
            )
        }
        for rank, pid, wid in plan(rows, prior, priority, missing):
            if len(attempts) >= 15:
                break
            if rank == 2 and any(a["rank"] == 2 and a["status"] == "ok" for a in attempts):
                break
            if any(
                (d / (work_id(x) + ".xml")).exists()
                for d in [source, folder]
                for row in rows
                if row["id"] == pid
                for x in row["records"]
            ):
                continue
            if any(a["id"] == pid or a["work"] == wid for a in attempts) and not retry:
                continue
            if (folder / (wid + ".xml")).exists():
                continue
            info = balance()
            state.setdefault("start", info)
            if info["daily_budget_usd"] != 1 or info["daily_remaining_usd"] < 0.02:
                break
            if sum(a["usd"] for a in attempts) + 0.01 > 0.150001:
                break
            item = dict(id=pid, work=wid, rank=rank, status="interrupted", usd=0.01)
            attempts.append(item)
            record()
            try:
                r = session.get(
                    f"https://content.openalex.org/works/{wid}.grobid-xml",
                    timeout=(10, 45),
                    allow_redirects=False,
                )
                item["status"] = str(r.status_code)
                cost = r.headers.get("X-RateLimit-Credits-Used")
                if cost is not None:
                    item["usd"] = int(cost) / 10000
                if r.status_code == 200:
                    data = r.content
                    if (
                        len(data) > 12_000_000
                        or b"<!DOCTYPE" in data
                        or token.encode() in data
                        or not ET.fromstring(data).tag.endswith("TEI")
                    ):
                        raise ValueError("invalid XML")
                    atomic(folder / (wid + ".xml"), data)
                    item["status"] = "ok"
                if r.status_code in (401, 403, 429) or cost is None or item["usd"] > 0.01:
                    break
            except (ValueError, ET.ParseError, requests.RequestException) as e:
                item["status"] = type(e).__name__
            finally:
                record()
            time.sleep(0.6)
        state["finish"] = balance()
        record()
    except (requests.RequestException, ValueError, KeyError) as e:
        print("sampling stopped:", type(e).__name__)
    finally:
        session.close()
    print(
        "XML", sum(a["status"] == "ok" for a in attempts), "budget", round(sum(a["usd"] for a in attempts), 4)
    )
