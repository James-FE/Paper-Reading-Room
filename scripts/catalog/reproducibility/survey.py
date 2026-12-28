"""Conservative paper-level signals and a separate, minimal public projection."""

import re
from urllib.parse import quote


# These are topic and method cues. They do not prove that a resource is available.
CUES = {
    "行为实验": r"\b(?:participants?|(?:within|between)[- ]subjects?|human subjects?|subjects were (?:recruited|tested|asked|assigned)|behavioral experiments?|human judgments?|respondents?|online experiments?|psychophysical|questionnaires?|behavioral studies|human raters?)\b",
    "语言模型": r"\b(?:LLMs?|VLMs?|MLLMs?|large (?:vision[- ]|multimodal )?language models?|large multimodal models?|GPT-?[34o5][\w.-]*|ChatGPT|language models?|vision.language models?)\b",
    "计算模型": r"\b(?:latent modeling|computational (?:models?|modeling)|neural (?:networks?|models?)|bayesian models?|deep learning|transformers?|reinforcement learning|classification model|regression model|encoder|model training|predictive models?|fine-tun\w+|we (?:train|fit|propose|develop|introduce)(?:ed)? [^.]{0,38}(?:model|network))\b",
    "recruit": r"\b(?:participants (?:experienced|responded|provided|solved|listened|decided)|(?:we|study) recruited \d+ [\w -]{0,28}(?:students|participants|adults)|we (?:recruited|tested|surveyed)\s+(?:\d+|[a-z-]+ )?(?:\s*(?:adult|child|human|native|online|student|english|speaking)\w*)*\s*(?:participants?|subjects?|children|adults?|students?|speakers?)|(?:\d+\s+)?(?:participants|children|adults|infants) (?:were (?:recruited|asked|assigned|tested|presented)|completed|judged|rated|performed|played|learned|read|saw|viewed|watched|chose|selected|made|reported|evaluated))\b",
    "问卷": r"\b(?:questionnaires?|survey items?|language background survey|cross-sectional survey|self-report scales?)\b",
    "刺激物": r"\b(?:stimuli|stimulus (?:set|presentation|materials?)|experimental items)\b",
    "提示词": r"\b(?:prompts?|prompting|few-shot examples?)\b",
    "行为数据": r"\b(?:reaction times?|response times?|behavioral data|eye[- ]tracking data|participant responses?)\b",
    "API": r"\b(?:OpenAI|Anthropic|Gemini|GPT-[\w.-]+|infini-gram|Google)\s*(?:'s )?API\b",
    "预训练": r"\bpre[- ]?trained\b",
    "GPU": r"\b(?:NVIDIA\s+)?(?:[AHV][18]00|A6000|(?:GeForce\s+)?RTX\s*(?:[2345]0[789]0|[A6]000))\b",
    "设备显存": r"\b(?:[AHV][18]00|RTX\s*\d{4})\s*[\[(]?\d+\s*G[i]?B\b",
    "耗时": r"\b(?:training (?:took|takes|requires)|trained for|requiring)\s+(?:approximately )?\d+(?:\.\d+)?\s*(?:GPU[- ]?)?(?:minutes|hours|days)\b",
    "barrier": r"\b(?:our (?:raw )?data(?:set)?|the participant data|the raw data|the data used in this study) (?:cannot be (?:shared|released)|(?:is|are) (?:private|not publicly available))\b",
    "request": r"\b(?:access|(?:the |our )?data(?:set)?) (?:is |are )?available (?:only )?upon (?:reasonable )?request\b",
}
NAMES = re.compile(
    r"\b(?:CHILDES|BabyLM|CANDOR|ImageNet|MNIST|CIFAR-?(?:10|100)|DEAP|SEED(?:-[A-Z][A-Z0-9]*)*|DREAMER|COCO|MemCat|THINGS-EEG|GLUE|MMLU|GSM8K|HumanEval|GPQA|AIME|BBH|WordNet|WikiText-103|Provo Corpus|Natural Stories|BNC|LAION-400M|LibriSpeech|Common Voice|Algonauts 2025|AVA dataset|KaggleERN)\b"
)
DATA_FILES = r"(?:^|/)(?:data/(?:human_consensus|filtered_annotations|personalitybench)|data/(?:exp\d+|fig\d+|entropy_data)|datasets?/[^/]+|corpus_data/|human_[^/]*gameplay|analyzed_trajectory/|graded scores|results_merged/|results_zipf|GPT_partialPooling_data|.*(?:responses|participant_data|trial_data)).*\.(?:jsonl?|csv|tsv|pkl|xlsx?|rds|txt)$"
MATERIALS = {
    "提示词": r"(?:^|/)(?:[\w-]*prompts?|prompt_templates)/.+\.(?:txt|jsonl?|md|yaml)$",
    "刺激物": r"(?:/|^)(?:\d+ )?(?:stimuli|materials|questions)/.+\.(?:txt|json|png|jpg|stims|wav|tsv)$",
    "问卷": r"(?:questionnaire|survey_items).*\.(?:csv|json|pdf|txt)$",
}


def signals(docs):
    result = {}
    for url, page, raw in docs:
        text = re.split(r"(?i)\b(?:references|bibliography)\s+(?=[A-Z][\w-]+,)", raw)[0]
        for key, pattern in CUES.items():
            if key in result:
                continue
            if page and key in (
                "行为实验",
                "计算模型",
                "语言模型",
                "问卷",
                "刺激物",
                "提示词",
                "行为数据",
                "recruit",
                "预训练",
            ):
                continue
            for match in re.finditer(pattern, text, re.I):
                around = text[max(0, match.start() - 70) : match.end() + 75]
                if key == "recruit" and re.search(
                    r"simulated|virtual participants|synthetic|LLM participants|prior stud|previously",
                    around,
                    re.I,
                ):
                    continue
                if key == "耗时" and not re.search(r"train|GPU|comput|model", around, re.I):
                    continue
                if key == "GPU" and not re.search(r"GPU|NVIDIA|train|inference|comput|execut", around, re.I):
                    continue
                result[key] = dict(value=match[0], url=url, page=page, context=around)
                break
        if not page:
            for m in NAMES.finditer(text):
                around = text[max(0, m.start() - 60) : m.end() + 50]
                if re.search(
                    r"\b(?:use[d]?|using|train\w*|on|across|dataset|corpus|benchmark\w*|evaluat\w*|from)\b",
                    around,
                    re.I,
                ):
                    result["data:" + m[0]] = dict(url=url, page=page, context=around)
    return result


def readme_constraints(readme, facts, proof):
    """Keep availability and method requirements distinct from repository visibility."""
    text = " ".join(readme.split())
    if re.search(r"\bOpenAI(?: API|_API_KEY)\b", text, re.I):
        facts["needs"] = ["OpenAI API"]
        proof["API"] = "README"
    examples = re.search(r"\bonly (?:\w+ ){0,2}synthetic (?:\w+ ){0,2}(?:examples?|samples?)\b", text, re.I)
    if examples:
        facts["dataScope"] = "examples"
        proof["dataScope"] = "README"
    if examples and re.search(
        r"\bprivacy\b[^.]{0,180}\b(?:original|full)\b[^.]{0,55}\btranscripts?\b", text, re.I
    ):
        facts["barrier"] = "受隐私限制，完整真人对话转录未公开，仓库仅提供合成示例。"
    elif re.search(
        r"\b(?:original|raw|core|participant|full|study|research) (?:data(?:set)?|transcripts?) "
        r"(?:(?:is|are) (?:not (?:publicly )?(?:available|released|shared)|private)|cannot be (?:shared|released))\b",
        text,
        re.I,
    ):
        facts["barrier"] = "作者说明原始研究数据受限，需核实替代数据。"
    elif re.search(r"access is available upon request|ApplicationForm/apply_form", text, re.I):
        facts["barrier"] = "部分研究数据须申请访问，先核实授权范围。"
    if "barrier" in facts:
        proof["barrier"] = "README"


def project_facts(project):
    """Only count published files from a paper-supplied project, not a platform mention."""
    if not project:
        return {}, {}
    url = project["link"]
    claim = project["claim"]
    if claim["subdir"]:
        url += "/tree/" + claim["branch"] + "/" + claim["subdir"]
    paths = project.get("files", [])
    if not paths or project.get("code", {}).get("attribution") == "第三方复现":
        return {}, {}
    code = project.get("code", {})
    reverse = any(r["field"] in ("arXiv", "title") for r in code.get("reverse", []))
    owner = (
        reverse
        or re.search(r"\b(?:our )?(?:code|scripts|implementation|pipeline)\b", claim["context"].lower())
        or re.search(r"\dcode\b", claim["context"], re.I)
    )
    if (
        not owner
        and "github.com" in url
        and not re.search("study data|full materials", claim["context"], re.I)
    ):
        return dict(resource=url), {}
    facts, proof = {}, {}
    implementation = next(
        (
            f
            for f in paths
            if re.search(r"\.(?:R|py|ipynb|m|jl|rmd|tsx?)$", f, re.I)
            and not re.search(r"(?:^|/)(?:setup|__init__|config|test)\.py$", f)
        ),
        None,
    )
    if owner and implementation:
        facts["code"] = url
        proof["code"] = implementation
        entry = []
        for label, key in [("训练", "training"), ("评估", "evaluation"), ("实验", "experiment")]:
            files = code.get("entries", {}).get(key, [])
            if files:
                entry.append(label + " · " + files[0])
        entry = [e for e in entry if not re.search(r"make_data|prepare_data", e, re.I)]
        if not entry:
            candidate = next(
                (
                    f
                    for f in paths
                    if re.search(
                        r"(?i)(?:^|/)(?:[^/]*repro\.ipynb|[^/]*analysis\.ipynb|experiment/index\.html|[^/]*analysis[^/]*\.R|run\.sh)$",
                        f,
                    )
                ),
                None,
            )
            if candidate:
                entry = ["实验 · " + candidate]
        if not entry:
            candidate = next(
                (
                    f
                    for f in paths
                    if re.search(
                        r"(?i)(?:^|/)(?:main|run|run_[\w-]+|pretrain[\w-]*|analysis|eval[\w-]*|experiment)\.(?:py|sh|R|ipynb)$",
                        f,
                    )
                ),
                None,
            )
            if candidate:
                entry = ["运行 · " + candidate]
        if entry:
            facts["entries"] = entry
    elif owner:
        facts["project"] = url
    else:
        facts["resource"] = url
    readme = project.get("readme", "")
    readme_constraints(readme, facts, proof)

    def figure(path):
        return bool(re.search(r"(?i)(?:^|/)fig(?:ure)?[_-]?\d+", path))

    data = next(
        (
            f
            for f in sorted(paths, key=lambda path: (figure(path), len(path)))
            if re.search(DATA_FILES, f, re.I)
            and not re.search(
                r"(?i)description|graded scores|location|label[s]?\.csv|submission|example|example_data|placeholder|template|config|README",
                f,
            )
        ),
        None,
    )
    if data:
        proof["data"] = data
        if facts.get("dataScope") == "examples":
            count = re.search(r"\bonly (\w+) synthetic dialogue examples\b", " ".join(readme.lower().split()))
            number = count[1] if count else ""
            digits = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5"}
            number = digits.get(number, number)
            label = f"{number} 个合成对话示例" if number.isdecimal() else "合成示例"
        elif figure(data):
            facts["dataScope"] = "figures"
            label = "图表数据"
        else:
            label = "公开数据文件"
        target = (
            project["link"] + "/blob/HEAD/" + quote(data)
            if "github.com/" in url and "participant" not in data.lower()
            else url
        )
        facts["data"] = [[label, target]]
    for kind, rx in MATERIALS.items():
        f = next((p for p in paths if re.search(rx, p, re.I)), None)
        if f:
            proof[kind] = f
            facts.setdefault("materials", []).append(kind)
            facts["materialLink"] = url
    if code.get("dependency_paths"):
        facts["dependencies"] = code["dependency_paths"][:2]
    return facts, proof


def survey(p, docs, projects, meta):
    clues = signals(docs)
    for kind in ("行为实验", "计算模型", "语言模型"):
        if kind not in clues and (match := re.search(CUES[kind], p["t"], re.I)):
            clues[kind] = dict(value=match[0], url=p["url"], page=0, section="title", context=p["t"])
    facts = {}
    if len(docs) > 1:
        facts["pdf"] = docs[1][0]
    kinds = [k for k in ("行为实验", "计算模型", "语言模型") if k in clues]
    if "问卷" in clues and "行为实验" not in kinds:
        kinds.insert(0, "行为实验")
    if "recruit" in clues:
        facts["recruit"] = True
        if "行为实验" not in kinds:
            kinds.insert(0, "行为实验")
    if kinds:
        facts["types"] = kinds
    evidence = []
    for project in projects:
        part, proof = project_facts(project)
        if not part:
            evidence.append(dict(claim=project["claim"], files={}, status="unknown"))
            continue
        for field, value in part.items():
            if field not in facts:
                facts[field] = value
        evidence.append(
            dict(claim=project["claim"], files=proof, readme_match=project.get("code", {}).get("reverse", []))
        )
    if facts.get("project") and "code" in facts:
        facts.pop("project")
    if meta and meta.get("suppFiles"):
        facts.setdefault("resource", p["url"])
    for key in clues:
        if key.startswith("data:"):
            facts.setdefault("data", []).append([key[5:], None])
    if "materials" not in facts:
        items = [k for k in ("刺激物", "问卷", "提示词") if k in clues]
        if items:
            facts["materials"] = items
    if "行为数据" in clues:
        facts["behavior"] = True
    compute = [k + " · " + clues[k]["value"] for k in ("GPU", "设备显存", "耗时") if k in clues]
    if compute:
        facts["compute"] = compute
    needs = facts.get("needs", [])
    if "API" in clues and clues["API"]["value"] not in needs:
        needs.append(clues["API"]["value"])
    if "预训练" in clues:
        needs.append("预训练模型")
    if needs:
        facts["needs"] = needs
    if "barrier" in clues:
        facts["barrier"] = "原文明确限制数据共享，先核实授权与替代方案。"
    elif "request" in clues:
        facts["caution"] = "原文提示需申请访问，先核实许可。"
    elif (
        not facts.get("barrier")
        and facts.get("dataScope") not in ("examples", "figures")
        and facts.get("code")
        and any(u for _, u in facts.get("data", []))
        and (facts.get("entries") or facts.get("materialLink"))
    ):
        facts["priority"] = True
    return dict(
        paperId=p["paperId"],
        title=p["t"],
        url=p["url"],
        metadata=bool(meta),
        status="matched_preprint" if "pdf" in facts else "abstract_checked",
        evidence=clues,
        projects=evidence,
        facts=facts,
    )


def kdd_facts(row):
    """Project the existing local result. Never contact a KDD source."""
    code = row["code"]
    facts = {"types": ["计算模型"], "date": row["checked"]}
    if row["fulltext"]["status"] == "ok":
        facts["pdf"] = row["fulltext"]["url"]
    if code["status"] in ("官方代码已公开", "官方代码部分公开"):
        facts["code"] = code["url"]
        if code["status"] == "官方代码部分公开":
            facts["partial"] = True
        entries = [
            label + " · " + code["entries"][key][0]
            for key, label in (("training", "训练"), ("evaluation", "评估"), ("experiment", "实验"))
            if code["entries"].get(key)
        ]
        if entries:
            facts["entries"] = entries
        dep = code.get("dependencies")
        if isinstance(dep, dict) and dep.get("paths"):
            facts["dependencies"] = dep["paths"][:2]
    for data in row["datasets"]:
        source = data.get("source") or {}
        url = source.get("download") if data["availability"] == "public_verified" else None
        if url and "huggingface.co/" in url:
            url = url.replace("/resolve/", "/blob/")
        name = data["name"] + (" 镜像" if url and source.get("origin") != "original" else "")
        facts.setdefault("data", []).append([name, url])

    def values(key):
        entries = row["hardware"].get(key)
        return [x["value"] for x in entries] if isinstance(entries, list) else []

    compute = []
    for key, label in [
        ("gpu", "设备"),
        ("vram", "设备显存"),
        ("training_memory", "训练占用"),
        ("inference_memory", "推理占用"),
    ]:
        if vals := values(key):
            compute.append(label + " · " + " / ".join(vals))
    for val in values("training_time"):
        if m := re.search(r"\d+(?:[–-]\d+)?\s*(?:s/epoch|minutes|hours|days|h per model)", val):
            compute.append("训练 · " + m[0])
    for m in row["experiments"]["measurements"]:
        compute.append(f"{m['dataset']} {m['horizon']} 步 · {m['memory']}")
    if compute:
        facts["compute"] = compute
    needs = values("backbone")[:2] + [m["weights"] for m in row["experiments"].get("models", [])]
    if needs:
        facts["needs"] = needs
    if row["grade"] == "A":
        facts["priority"] = True
    issues = [
        s
        for s in row["obstacles"]
        if s not in ("单卡可行性待核", "最低显存未知", "入口待核", "官方实现待核", "未核实公开实验数据")
    ]
    if issues:
        facts["caution"] = "。".join(issues[-2:]) + "。"
    return facts
