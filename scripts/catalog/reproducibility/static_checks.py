"""Bounded source review. Only inspect text, never import a paper's modules."""

import json
import re
from pathlib import PurePosixPath

U = "unknown"


def model_sources(text, url):
    results = []
    # Keep the load and its exception handler within the same wrapper.
    for block in re.finditer(r"(?ms)^class (\w+).*?(?=^class |\Z)", text):
        body = block[0]
        loads = list(
            re.finditer(r"""(?m)^[ \t]*\w[^#\n]*?\.from_pretrained\(\s*['"]([\w.-]+/[\w.-]+)['"]""", body)
        )
        for load in loads:
            row = dict(
                wrapper=block[1],
                weights=load[1],
                url=url,
                fallback=U,
                line=text.count("\n", 0, block.start() + load.start()) + 1,
            )
            warning = re.search(
                r"(?im)^[ \t]*print\([^\n]*load failed[^\n]{0,120}?using ([\w -]+?) fallback", body
            )
            call = re.search(r"(?m)^\s*return self\._fallback\(", body)
            if (
                len(loads) == 1
                and warning
                and call
                and load.end() < warning.start() < call.start()
                and re.search(r"(?m)^\s*except\b", body[load.end() : warning.start()])
            ):
                row.update(
                    fallback=warning[1],
                    snippet=warning[0].strip()[:180],
                    warning_line=text.count("\n", 0, block.start() + warning.start()) + 1,
                    return_line=text.count("\n", 0, block.start() + call.end()) + 1,
                )
            results.append(row)
    return results


def inputs(name, listing, sources, paths):
    required, generated, evidence = set(), set(), []
    splits = set()
    for url, text in sources.values():
        for i, line in enumerate(text.splitlines(), 1):
            if line.lstrip().startswith("#") or re.search(
                "(?i)token|password|secret|api_key|https?://", line
            ):
                continue
            split = re.search(r"""\._load_npz\(['"]([\w-]+)['"]\)""", line)
            if split:
                splits.add(split[1] + ".npz")
                evidence.append(dict(url=url, line=i, snippet=line.strip()[:160]))
            match = re.search(r"""(?:/|['"])([\w{}.-]+\.(?:npy|npz|csv))['"]""", line)
            if not match:
                continue
            key = match[1]
            if "savez" in line or ("{split_name}" in key and "np.savez(" in text):
                generated.add(key)
            elif re.search(r"\b(?:np\.load|read_csv)\(|\b(?:input_path|data_path|path)\s*=", line):
                required.add(key)
            else:
                continue
            evidence.append(dict(url=url, line=i, snippet=line.strip()[:160]))
    # A conditional producer can supply split files, not the original sensor data.
    if splits and "{split_name}.npz" in generated:
        generated.remove("{split_name}.npz")
        generated.update(splits)
        required.discard("{split_name}.npz")
    required.update(splits)
    required -= generated
    supplied = {PurePosixPath(p).name for p in paths if name in PurePosixPath(p).parts}
    fmt = PurePosixPath(listing).suffix
    missing = sorted(required - supplied - {PurePosixPath(listing).name})
    status = U
    if required and fmt:
        if missing and fmt not in {PurePosixPath(x).suffix for x in required}:
            status = "conversion_required"
        else:
            status = "missing_files" if missing else "format_match"
    return dict(
        status=status,
        listing=listing or U,
        required=sorted(required),
        missing=missing,
        repository_files=sorted(supplied & required),
        generated=sorted(generated),
        evidence=evidence,
    )


def inspect_sources(cache, tree_url, code, paths, experiments, used, offline):
    runs = experiments["configurations"]
    if not runs or not cache or not tree_url or not cache.available(tree_url):
        return
    tree = json.loads(cache.get(tree_url))
    rev = tree.get("sha", "")
    if not re.fullmatch("[0-9a-f]{40}", rev) or tree.get("truncated"):
        return
    link = code["url"].removeprefix("https://github.com/")
    sources = {}
    entries = {x["entry"] for x in runs if x["entry"].endswith(".py")}
    extra = sorted(
        p for p in paths if re.search(r"(?:^|/)(?:teachers?|dataset|exp_long_term_forecasting)\.py$", p)
    )
    for p in list(dict.fromkeys(sorted(entries) + extra))[:5]:
        if not re.fullmatch(r"[\w./-]+\.py", p) or ".." in p.split("/"):
            continue
        url = f"https://raw.githubusercontent.com/{link}/{rev}/{p}"
        if offline and not cache.available(url):
            continue
        text = cache.get(url).decode("utf8", "replace")
        if text:
            sources[p] = (url, text)
    experiments["inspected_sources"] = [url for url, _ in sources.values()]
    notes = experiments["notices"]
    models = [row for url, text in sources.values() for row in model_sources(text, url)]
    experiments["models"] = models
    for model in models:
        if model["fallback"] != U:
            notes["fallback_" + model["wrapper"]] = dict(
                url=model["url"],
                type="source",
                line=model["warning_line"],
                confidence="confirmed",
                snippet=model["snippet"],
            )
    for p, (url, text) in sources.items():
        # Unconditional import of a sibling that is absent in a non-truncated tree.
        parent = str(PurePosixPath(p).parent)
        if not parent.isidentifier() or not any(
            "from " + p[:-3].replace("/", ".") + " import " in sources.get(e, ("", ""))[1] for e in entries
        ):
            continue
        for imp in re.finditer(r"(?m)^from " + re.escape(parent) + r"\.(\w+) import \w+", text):
            target = parent + "/" + imp[1]
            if target + ".py" not in paths and not any(x.startswith(target + "/") for x in paths):
                notes["missing_module"] = dict(
                    type="source",
                    url=url,
                    snippet=imp[0],
                    confidence="inferred",
                    line=text.count("\n", 0, imp.start()) + 1,
                )
    for run in runs:
        ds = run["dataset"]
        source = used[ds].get("source") or {}
        listing = source.get("snippet", "") if source.get("type") == "file listing" else ""
        entry = run["entry"]
        ev = run["evidence"]
        file = ev.get("data_file", U)
        run["inputs"] = dict(status=U)
        if ev.get("script") and file != U and file == PurePosixPath(listing).name:
            run["inputs"] = dict(
                status="format_match",
                listing=listing,
                evidence=[dict(url=ev["script"], snippet="--data_path " + file)],
            )
        if entry in sources:
            related = {entry: sources[entry]}
            if "from dataset import " in sources[entry][1] and "dataset.py" in sources:
                related["dataset.py"] = sources["dataset.py"]
            run["inputs"] = inputs(ds, listing, related, paths)
