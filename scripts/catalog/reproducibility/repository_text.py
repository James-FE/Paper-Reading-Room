"""Exact repository input text and optional, local SOMEF Core results."""

import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


def raw_file(cache, link, name, offline):
    url = "https://raw.githubusercontent.com" + urlsplit(link).path + "/HEAD/" + name
    if offline and not cache.available(url):
        return "", url
    return cache.get(url).decode("utf-8-sig", "replace"), url


def requirements(data, text):
    original = {s.strip() for s in text.splitlines()}
    values = []
    for rec in data.get("requirements", []):
        value = rec.get("result", {}).get("value", "")
        if value in original and re.fullmatch(r"[A-Za-z0-9][\w.,<>=!~+\[\] -]{0,99}", value):
            values.append(value)
    return sorted(set(values))


def read_repository(cache, link, paths, offline, exe=None):
    if urlsplit(link).hostname != "github.com":
        return "", "", {}
    readme = next(
        (s for s in sorted(paths, key=len) if re.fullmatch(r"(?:[\w-]+/)?README\.md", s, re.I)), None
    )
    text, url = raw_file(cache, link, readme, offline) if readme else ("", "")
    if "requirements.txt" not in paths:
        return text, url, {}
    source = "https://raw.githubusercontent.com" + urlsplit(link).path + "/HEAD/requirements.txt"
    if not exe and not cache.available(source):
        return text, url, {}
    deps, _ = raw_file(cache, link, "requirements.txt", offline)
    if not deps:
        return text, url, {}
    key = hashlib.sha256((link + "\n" + deps).encode()).hexdigest()
    dst = cache.folder / (key + ".somef.json")
    if not dst.exists() and exe:
        # Only a fixed input manifest, never a checkout or runnable script.
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "input"
            folder.mkdir()
            (folder / "requirements.txt").write_text(deps, encoding="utf8")
            result = Path(tmp) / "result.json"
            try:
                subprocess.run(
                    [str(Path(exe).resolve()), "describe", "-l", str(folder), "-o", str(result)],
                    cwd=tmp,
                    timeout=60,
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    env={**os.environ, "PYTHONUTF8": "1"},
                )
                data = json.loads(result.read_bytes())
                dst.write_text(json.dumps(data), encoding="utf8")
            except (OSError, ValueError, subprocess.SubprocessError):
                return text, url, {"status": "failed", "url": source}
    if not dst.exists():
        return text, url, {}
    return (
        text,
        url,
        dict(
            status="checked",
            tool="somef_core",
            url=source,
            packages=requirements(json.loads(dst.read_bytes()), deps),
        ),
    )
