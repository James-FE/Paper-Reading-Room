"""Rules for evidence attribution. All inputs are local text or metadata."""

import re
from pathlib import PurePosixPath

UNKNOWN = "unknown"
SIZE = r"\d+(?:\.\d+)?\s*[MG]i?B\b"
SEP = r"\s*(?:(?:is|of|was|at|about|approximately|=|:|≈)\s*){0,3}"
EXTRA = {
    "training_memory": r"(?:peak )?training (?:GPU )?memory(?: usage| consumption)?" + SEP + SIZE,
    "inference_memory": r"(?:peak )?inference (?:GPU )?memory(?: usage| consumption)?" + SEP + SIZE,
    "model_memory": r"model mem(?:ory|\.)?(?: footprint)?" + SEP + SIZE,
    "peak_memory": r"peak (?:GPU )?memory(?: usage| consumption)?" + SEP + SIZE,
    "minimum": r"(?:minimum (?:required )?(?:VRAM|GPU memory|memory requirement)"
    + SEP
    + SIZE
    + r"|(?:minimum|requires? at least|at least)\s+"
    + SIZE
    + r" (?:of )?(?:VRAM|GPU memory))",
    "parameters": r"(?:model parameters?|parameter count|params)\s*\(?"
    + SEP
    + r"\d+(?:\.\d+)?\s*(?:[KMB]|million|billion)\b|\b\d+(?:\.\d+)?\s*(?:[KMB]|million|billion) (?:trainable )?parameters?",
    "batch_size": r"\bbatch[-_ ]size(?: is set to| set to)?" + SEP + r"\d+\b",
    "epochs": r"\b(?:\d+\s+epochs?|(?:train_)?epochs?" + SEP + r"\d+)\b",
    "inference_time": r"inference (?:time|latency|takes)"
    + SEP
    + r"\d+(?:\.\d+)?\s*(?:ms|s|seconds?|minutes?)\b",
    "experiment_time": r"(?:total runtime|experiment(?:s)? (?:took|lasted|takes?))"
    + SEP
    + r"\d+(?:\.\d+)?\s*(?:seconds?|hours?|days?|minutes?)\b",
    "backbone": r"\b(?:Chronos[- ]?Bolt(?:-[\w-]+)?|TimesFM|Moirai)\b",
}


def efficiency_table(text, title, link, hardware, cite):
    # Some pypdf rows have two touching decimals. Only split with corroborating precision.
    header = re.search(
        r"Model Params \(M\) Model Mem\. \(MiB\) All Mem\. \(MiB\) Speed \(ms/iter\)", text, re.I
    )
    if not header or "inference" not in text[max(0, header.start() - 350) : header.start()].lower():
        return
    rows = text[header.end() : header.end() + 500]
    if not re.search(r"\d+\.\d{3} \d+\.\d{3} \d+\.\d{3} \d+\.\d{3}\b", rows):
        return
    for m in re.compile(
        r"\b([A-Za-z][\w-]*?)\s*(\d+\.\d{3})\s+(\d+\.\d{3})\s*(\d+\.\d{3})\s+(\d+\.\d{3})\b"
    ).finditer(text, header.end(), header.end() + 500):
        if m[1].lower() not in (link.split("/")[-1].lower(), title.split(":")[0].lower(), "ours"):
            continue
        ev = cite(m)
        ev.update(header=header[0], method="inference table, three decimals inferred")
        for key, number, unit in zip(
            ("parameters", "model_memory", "inference_memory", "inference_time"),
            m.groups()[1:],
            ("M", "MiB", "MiB", "ms/iter"),
        ):
            hardware[key].append(dict(value=number + " " + unit, evidence=ev))


def dataset(name, match, text, source, evidence):
    clause = (
        re.split(r"[,;.]|\band\b", text[max(0, match.start() - 45) : match.start()], flags=re.I)[-1]
        + " "
        + match[0]
        + " "
        + re.split(r"[,;.]|\band\b", text[match.end() : match.end() + 65], flags=re.I)[0]
    )
    if re.search(r"\b(?:private|proprietary|non.public|not publicly available)\b", clause, re.I):
        status = "private"
    elif re.search(r"upon request|by application|requires? (?:approval|permission)|on request", clause, re.I):
        status = "application_required"
    elif source is not None:
        status = "public_verified"
    elif re.search(r"\bpublic(?:ly available)?\b", clause, re.I):
        status = "public_likely"
    else:
        status = UNKNOWN
    return dict(
        name=name,
        evidence=evidence,
        availability=status,
        source=source,
        provenance=(source or {}).get("origin", "mirror" if source is not None else UNKNOWN),
        license=UNKNOWN,
        application="yes" if status == "application_required" else UNKNOWN,
    )


def evaluate(code, used, signals, hw, all_public):
    verified = [x["name"] for x in used.values() if x["availability"] == "public_verified"]
    private = "private" in signals or any(x["availability"] == "private" for x in used.values())
    apply = "application" in signals or any(
        x["availability"] == "application_required" for x in used.values()
    )
    data = (
        "全部主要基准公开"
        if all_public
        else "部分公开"
        if verified
        else "需申请"
        if apply
        else "私有"
        if private
        else UNKNOWN
    )
    counts = {x["value"] for x in hw["gpu_count"]}
    minimum = []
    for x in hw["minimum"]:
        m = re.search(r"(\d+(?:\.\d+)?)\s*([GM])i?B", x["value"], re.I)
        if m:
            minimum.append(float(m[1]) / (1024 if m[2].upper() == "M" else 1))
    compute = (
        "明确高门槛"
        if minimum and max(minimum) >= 48
        else "有低资源证据"
        if minimum and max(minimum) <= 8
        else "单卡和多卡实验"
        if "1" in counts and len(counts) > 1
        else "单卡实验"
        if counts == {"1"}
        else "多卡实验"
        if counts
        else UNKNOWN
    )
    official = code["status"] == "官方代码已公开"
    entry = any(
        code.get(k) == "yes" and code["evidence"][k]["type"] in ("entry", "README + tree")
        for k in ("training", "evaluation")
    )
    issues = []
    if not official:
        issues.append("官方实现待核")
    if not entry:
        issues.append("入口待核")
    if not verified:
        issues.append("未核实公开实验数据")
    elif not all_public:
        issues.append("仅确认部分基准，划分和授权待核")
    if private:
        issues.append("含私有数据")
    if apply:
        issues.append("申请条件待核")
    if "industrial" in signals:
        issues.append("工业数据授权待核")
    if not minimum:
        issues.append("最低显存未知")
    if compute == UNKNOWN:
        issues.append("单卡可行性待核")
    if hw["commercial_api"] or hw["special_hardware"]:
        issues.append("专用资源依赖待核")
    if compute == "明确高门槛":
        issues.append("最低显存较高")
    if "blocked" in signals or ("core_private" in signals and not verified):
        grade, category = "C", "存在明确障碍"
        issues.append("核心资源不可得")
    elif (
        official
        and entry
        and verified
        and not (hw["commercial_api"] or hw["special_hardware"] or compute == "明确高门槛")
    ):
        grade, category = "A", "优先调查"
    elif (
        verified
        or official
        or code["status"] in ("官方代码部分公开", "仅发现第三方复现")
        or code.get("experiment") == "yes"
    ):
        grade, category = "B", "值得进一步调查"
    else:
        grade, category = "D", "信息不足"
    return dict(
        grade=grade,
        category=category,
        obstacles=issues,
        public_experiments=verified,
        dimensions=dict(code=code["status"], data=data, compute=compute),
        confidence="inferred" if grade != "D" else UNKNOWN,
    )


def attribution(p, full, code, readme, paths, api, metadata):
    link = code["url"]

    def norm(s):
        return re.sub("[^a-z0-9]", "", s.lower())

    reverse = []
    ident = re.search(r"arxiv.org/(?:abs|pdf)/(\d{4}\.\d{4,5})", full.get("url", ""))
    for kind, url, body in [("README", link, readme), *metadata]:
        if not body:
            continue
        for field, value in [("DOI", p["doi"]), ("arXiv", ident[1] if ident else ""), ("title", p["title"])]:
            if not value:
                continue
            if field == "title":
                if len(norm(value)) < 14 or norm(value) not in norm(body):
                    continue
            elif not re.search(re.escape(value) + r"(?!\d)", body, re.I):
                continue
            reverse.append(dict(type=kind, url=url, field=field, snippet=value, confidence="confirmed"))
    author = next(
        (
            s.strip()
            for s in re.findall(r"(?:^|;)\s*([^();]+)\s*\(", p.get("authors", ""))
            if len(s.strip()) >= 6 and s.strip().lower() in readme.lower()
        ),
        None,
    )
    if author:
        reverse.append(dict(type="README", url=link, field="author", snippet=author, confidence="inferred"))
    code["reverse"] = reverse
    entrypoints = {}
    for path in sorted(paths):
        if re.search(r"(?:^|/)(?:tests?|examples?|baselines?|vendor|third_party|ablation[^/]*)/", path, re.I):
            continue
        parts = PurePosixPath(path).parts
        if (
            len(parts) > 2
            and parts[0].lower() in ("algorithm", "algorithms", "methods")
            and norm(parts[1]) != norm(link.split("/")[-1])
        ):
            continue
        base = PurePosixPath(path).name
        if re.fullmatch(r"(?:train(?:ing)?|eval(?:uate)?|test)(?:[-_][\w.-]+)?\.(?:py|sh)", base, re.I):
            key = "training" if base.lower().startswith("train") else "evaluation"
            entrypoints.setdefault(key, []).append(path)
    # Join command targets to actual files. Ambiguous basenames do not count.
    commands = list(re.finditer(r"(?:^|\s)(?:python3?|bash|sh)\s+(?:\./)?([\w./-]+\.(?:py|sh))\b", readme))
    for i, m in enumerate(commands):
        target = m[1]
        hits = [x for x in paths if x == target or x.endswith("/" + target)]
        if len(hits) != 1 or re.search(r"baseline|preprocess|pipeline|download|prepare_data", hits[0], re.I):
            continue
        path = hits[0]
        args = readme[
            m.end() : min(m.end() + 450, commands[i + 1].start() if i + 1 < len(commands) else len(readme))
        ]
        label = readme[max(0, m.start() - 42) : m.start()]
        mode = re.search(r"--is_training[ =]+([01])\b", args)
        if mode:
            key = "training" if mode[1] == "1" else "evaluation"
        elif re.search(r"--(?:train_)?epochs?[ =]+\d+", args) and re.search(r"\btraining\b", readme, re.I):
            key = "training"
        elif re.search(r"\b(?:evaluate|evaluation|testing|inference)\b", label, re.I):
            key = "evaluation"
        elif re.search(r"\b(?:train|training)\b", label, re.I):
            key = "training"
        elif re.search(
            r"(?:^|/)(?:run(?:_main)?|main)\.py$|(?:^|/)(?:scripts?|experiments)/.+\.(?:sh|py)$", path
        ) and re.search(
            r"experiment|run|forecast|benchmark|--data|--model|training|evaluation", readme, re.I
        ):
            key = "experiment"
        else:
            continue
        entrypoints.setdefault(key, []).append(path)
        code["evidence"][key] = dict(
            type="README + tree",
            url=link,
            snippet=path,
            command=(label + m[0] + args[:85]),
            confidence="inferred",
        )
    for k in ("training", "evaluation", "experiment"):
        if k not in entrypoints:
            code[k] = UNKNOWN
            code["evidence"].pop(k, None)
        else:
            code[k] = "yes"
            code["evidence"].setdefault(
                k, dict(type="file tree", url=api or link, snippet=entrypoints[k][0], confidence="inferred")
            )
            if code["evidence"][k]["snippet"] not in entrypoints[k]:
                code["evidence"][k]["snippet"] = entrypoints[k][0]
    code["entries"] = {k: sorted(set(v))[:10] for k, v in entrypoints.items()}
    identity = any(x["field"] != "author" for x in reverse)
    source = any(
        re.search(r"(?:^|/)(?:models?|experiments?|exp)/[^/]+\.py$", s, re.I)
        and not s.endswith("__init__.py")
        for s in paths
    )
    code["source_visible"] = bool(entrypoints or source)
    code["attribution"] = UNKNOWN
    if link == UNKNOWN:
        return
    if re.search(
        r"\b(?:unofficial (?:implementation|reproduction)|third.party reproduction)\b", readme[:450], re.I
    ):
        code["attribution"] = "第三方复现"
    elif (
        (
            re.search(
                r"dataset.only|dataset repository|repository (?:only )?(?:contains|provides) (?:the )?(?:data|datasets?)\b",
                readme[:400],
                re.I,
            )
            or any(x.endswith((".csv", ".npz")) for x in paths)
        )
        and not entrypoints
        and not source
    ):
        code["attribution"] = "仅数据集仓库"
    elif code["evidence"]["url"]["confidence"] == "confirmed":
        code["attribution"] = "官方双向确认" if identity else "作者明确提供"
    elif identity:
        code["attribution"] = "高可信候选"
