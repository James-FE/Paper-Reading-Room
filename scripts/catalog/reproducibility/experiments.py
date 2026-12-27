"""Join only local, explicit experiment evidence. Commands are unexecuted excerpts."""

import re
from pathlib import PurePosixPath

U = "unknown"
COMMAND = re.compile(
    r'(?m)^[ \t]*(?:\$ )?((?:[A-Z_]+=(?:"[^"\n]+"|\S+)\s+)*(?:python3?|bash|sh)\s+(?:-u\s+)?(?:\./)?([\w./-]+\.(?:py|sh))\b[^\n]*(?:\n[ \t]+--[^\n]*)*)'
)
SIZE = r"\d+(?:\.\d+)?\s*(?:MiB|GiB|MB|GB)"
STEP = r"(\d+)[- ]step"
SUBSET = r"\b([A-Z][A-Z0-9_-]{1,13}) dataset\b"


def costs(pages, url):
    found = []
    for page, raw in enumerate(pages, 1):
        text = " ".join(re.sub(r"(?<=[a-z])-\s*\n(?=[a-z])", "", raw).split())
        for m in re.finditer(
            r"(?:uses? (?:only )?(" + SIZE + r") of GPU memory|GPU memory\s*\((" + SIZE + r")\))", text, re.I
        ):
            left = text[max(0, m.start() - 145) : m.start()]
            # Require adjacent horizon and dataset, in either order.
            case = re.search(
                r"(?:For |for )" + STEP + r" forecasting on the " + SUBSET + r"[^.;]{0,50}$", left
            )
            rev = re.search(SUBSET + r"\s*\(" + STEP + r"\)\.\s*(?:Its |The )?$", left)
            if not case and not rev:
                continue
            horizon, name = case.groups() if case else reversed(rev.groups())
            start = m.start() - len(left) + (case or rev).start()
            end = re.search(r"\.\s+[A-Z]", text[m.end() : m.end() + 210])
            snippet = text[start : m.end() + (end.start() if end else 160)]
            epoch = re.search(r"training[^.;]{0,18}?(\d+(?:\.\d+)?\s*s/epoch)", snippet, re.I)
            found.append(
                dict(
                    dataset=name,
                    horizon=horizon,
                    memory=m[1] or m[2],
                    phase=U,
                    epoch_time=epoch[1] if epoch and not re.search(r"\bvs\b", epoch[0], re.I) else U,
                    total_time=U,
                    evidence=dict(
                        type="pdf", url=url, page_or_section=page, snippet=snippet, confidence="inferred"
                    ),
                )
            )
    return found


def warnings(text, url):
    result = {}
    for key, rx in {
        "checkpoint": r"(?:set \x60?[\w_]*MODEL_PATH.+(?:checkpoint|weight)|(?:requires?|download|load) (?:the )?pre[- ]?trained (?:model|checkpoint|weights))",
        "test_selection": r"(?:by default|default:).{0,100}(?:best|select|tune).{0,50}\btest\b.{0,35}(?:split|set|leak)",
        "validation_option": r"\b[A-Z_]*(?:POLICY|SPLIT)=val(?:idation|_auto)?\b",
        "limitation": r"^(?:warning|caution|limitation|important)\s*:.{5,160}",
    }.items():
        m = re.search(rx, text, re.I | re.M)
        if m:
            result[key] = dict(
                url=url,
                type="README",
                snippet=text[m.start() : text.find("\n", m.end()) if "\n" in text[m.end() :] else m.end()][
                    :240
                ],
                confidence="confirmed",
            )
    return result


def stage(path):
    for token, role in (
        ("preprocess", "preprocessing"),
        ("pre[_-]?train", "pretraining"),
        ("fine[_-]?tune", "finetuning"),
        ("train", "training"),
        ("eval(?:uate)?|test", "evaluation"),
    ):
        if re.search(r"(?:^|/)(?:" + token + r")(?=[/_.-])", path, re.I):
            return role
    return U


def workflow(runs, chosen):
    """Follow README order, avoiding alternative commands within one stage."""
    candidates = [r for r in runs if all(r[k] == chosen[k] for k in ("dataset", "subset", "horizon"))]

    def phase(r):
        return r.get("stage", r["role"])

    phases = [phase(r) for r in candidates]
    return [
        r
        for r in candidates
        if r == chosen
        or (
            phase(r) != phase(chosen)
            and phases.count(phase(r)) == 1
            and phase(r) in ("preprocessing", "pretraining", "finetuning", "training", "evaluation")
            and (phase(r) != "training" or stage(r["entry"]) == "training")
        )
    ]


def collect_experiments(text, url, paths, patterns, used, public, code, full, entry_cache=None):
    runs = []
    hints = warnings(text, url)
    metrics = costs(full["pages"], full.get("url"))
    large = re.search(r"https://www\.kaggle\.com/datasets/[\w-]+/largest\b", text, re.I)
    if large and re.search(r"(?i)(?:we use|training).{0,75}\bSD\b.{0,50}\bGLA\b", text):
        ev = dict(type="README", url=url, snippet=large[0], confidence="confirmed")
        used["LargeST"] = dict(
            name="LargeST",
            availability="public_likely",
            evidence=ev,
            source=dict(url=large[0], download=large[0], origin="author_link"),
            provenance="preprocessed subsets",
            application=U,
            license=U,
        )
    for m in COMMAND.finditer(text.replace("\r", "")):
        command, path = m.groups()
        if len(command) > 1600 or re.search(
            r"[;&|<>$]|https?://|(?:token|password|secret|api_key)[ =]", command, re.I
        ):
            continue
        files = [s for s in paths if s == path or s.endswith("/" + path)]
        if len(files) != 1 or re.search(r"(?:baseline|pipeline|download)", files[0], re.I):
            continue
        actual = files[0]
        explicit = re.search(r"(?:--(?:test_)?data(?:set)?[ =]+|DATASET_NAME=)([\w-]+)", command)
        filename = PurePosixPath(path).stem
        name = next(
            (k for k, rx in patterns.items() if rx.fullmatch(explicit[1] if explicit else filename)), None
        )
        horizon = re.search(r"(?:--(?:pred_len|horizon|T_p)[ =]+)(\d+)\b", command)
        length = horizon[1] if horizon else U
        mode = re.search(r"--is_training[ =]+([01])", command)
        role = (
            ("training" if mode[1] == "1" else "evaluation")
            if mode
            else next((k for k in ("training", "evaluation") if actual in code["entries"].get(k, [])), U)
        )
        step = stage(actual)
        if not mode and step != U:
            role = "training" if step in ("pretraining", "finetuning", "training") else step
        cfg = re.search(r"(?:-c|--config)\s+([\w./-]+/([A-Z]+)_\d+_(\d+)\.py)\b", command)
        subset = U
        if (
            cfg
            and large
            and "LargeST" in used
            and any(p.endswith("/" + cfg[1]) or p == cfg[1] for p in paths)
        ):
            name, subset, length = "LargeST", cfg[2], cfg[3]
        if not name and role == "training" and entry_cache and actual.endswith(".sh"):
            script_url = (
                "https://raw.githubusercontent.com/"
                + code["url"].split("github.com/")[-1]
                + "/HEAD/"
                + actual
            )
            if entry_cache.available(script_url):
                script = entry_cache.get(script_url).decode("utf8", "replace")
                for sm in re.finditer(
                    r"--data +([\w-]+)\b(?:(?!\bpython\b|--data ).){0,450}?--pred_len +(\d+)\b", script, re.S
                ):
                    key = next((k for k, rx in patterns.items() if rx.fullmatch(sm[1]) and k in used), None)
                    if key and not any(
                        x["entry"] == actual and x["dataset"] == key and x["horizon"] == sm[2] for x in runs
                    ):
                        # Bind the data filename to this invocation, not the previous command.
                        prefix = script[max(0, sm.start() - 500) : sm.start()]
                        invocation = re.split(r"\bpython3?\b", prefix)[-1]
                        arg = re.search(r"--data_path\s+([\w.-]+\.csv)\b", invocation)
                        runs.append(
                            dict(
                                dataset=key,
                                subset=U,
                                horizon=sm[2],
                                role=role,
                                entry=actual,
                                command=command,
                                evidence=dict(
                                    url=url,
                                    script=script_url,
                                    data_file=arg[1] if arg and arg[1].lower() == key.lower() + ".csv" else U,
                                    snippet=sm[0],
                                    type="README + script",
                                    confidence="inferred",
                                ),
                                download=(used[key].get("source") or {}).get("download", U),
                                cost=U,
                            )
                        )
        if name and role == U and actual in code["entries"].get("experiment", []):
            role = "experiment"
        if not name or role == U:
            continue
        file_hint = re.search(r"\b" + re.escape(name) + r"\.csv\b", text, re.I)
        if not explicit and not file_hint and name not in used:
            continue
        evidence = dict(
            type="README",
            url=url,
            snippet=command,
            confidence="inferred",
            path=actual,
            data_file=file_hint[0] if file_hint else U,
        )
        if name not in used:
            src = public.get(name)
            used[name] = dict(
                name=name,
                availability="public_verified" if src else U,
                source=src,
                evidence=evidence,
                provenance=(src or {}).get("origin", "mirror" if src else U),
                license=U,
                application=U,
            )
        if role != "preprocessing" and actual not in code["entries"].setdefault(role, []):
            code["entries"][role].append(actual)
        code[role] = "yes"
        code["evidence"].setdefault(role, dict(evidence, type="README + tree"))
        runs.append(
            dict(
                dataset=name,
                subset=subset,
                horizon=length,
                role=role,
                stage=step if not mode and step != U else role,
                entry=actual,
                command=command,
                evidence=evidence,
                download=(used[name].get("source") or {}).get("download", U),
                cost=next((x for x in metrics if x["dataset"] == subset and x["horizon"] == length), U),
            )
        )
    for cost in metrics:
        if cost["epoch_time"] == U and "training" in cost["evidence"]["snippet"].lower():
            cost["timing_review"] = "comparison requires verification"
    return dict(configurations=runs, measurements=metrics, notices=hints)
