"""Generate private review artifacts from the current, offline and baseline rows."""

import csv
import json
import re
from collections import Counter
from experiments import workflow
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

FILES = (
    "summary.md",
    "migration.md",
    "cleanup.md",
    "comparison.md",
    "results.csv",
    "results.json",
)


def summary(rows):
    manifests = [r["code"].get("dependencies") for r in rows]
    return {
        "已发现依赖文件": sum(
            isinstance(m, dict) and (m.get("status") == "yes" or "packages" in m) for m in manifests
        ),
        "已提取依赖清单": sum(isinstance(m, dict) and "packages" in m for m in manifests),
        "公开全文": sum(r["fulltext"]["status"] == "ok" for r in rows),
        "官方代码（含部分）": sum(
            r["code"]["status"] in ("官方代码已公开", "官方代码部分公开") for r in rows
        ),
        "训练入口": sum(r["code"]["training"] == "yes" for r in rows),
        "评估入口": sum(r["code"].get("evaluation") == "yes" for r in rows),
        "识别数据集": sum(bool(r["datasets"]) for r in rows),
        "全部主要数据公开": sum(r["main_public"] == "yes" for r in rows),
        "至少一个公开实验数据集": sum(
            any(x["availability"] in ("public mirror", "public_verified") for x in r["datasets"])
            for r in rows
        ),
        "GPU 型号": sum(bool(values(r, "gpu")) for r in rows),
        "训练时间": sum(bool(values(r, "training_time")) for r in rows),
        "优先调查": sum(r["category"] == "优先调查" for r in rows),
        "预训练权重依赖线索": sum(
            "checkpoint" in r["experiments"]["notices"] or bool(r["experiments"].get("models")) for r in rows
        ),
        "有效实验配置关联": sum(bool(r.get("experiments", {}).get("configurations")) for r in rows),
        "实验风险提示": sum(
            any(
                k in ("test_selection", "missing_module") or k.startswith("fallback_")
                for k in r["experiments"]["notices"]
            )
            for r in rows
        ),
        "输入格式匹配": sum(
            any(
                x.get("inputs", {}).get("status") == "format_match"
                for x in r["experiments"]["configurations"]
            )
            for r in rows
        ),
        "需转换或补文件": sum(
            any(x.get("inputs", {}).get("missing") for x in r["experiments"]["configurations"]) for r in rows
        ),
        "分阶段训练计划": sum(
            any(
                x.get("stage") == "pretraining"
                and any(
                    y.get("stage") == "finetuning" for y in workflow(r["experiments"]["configurations"], x)
                )
                for x in r["experiments"]["configurations"]
            )
            for r in rows
        ),
        **{f"{grade} 类": sum(r["grade"] == grade for r in rows) for grade in "ABCD"},
    }


def values(row, key):
    return [v["value"] for v in row["hardware"].get(key, []) if isinstance(v, dict)]


def merge(xs):
    return " | ".join(dict.fromkeys(xs)) or "unknown"


def save_csv(path, records, headings):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(headings)
        for r in records:
            for key, value in r.items():
                if isinstance(value, (list, tuple, dict, set)):
                    raise TypeError(f"Expected scalar CSV field: {key}")
            writer.writerow(
                [
                    "'" + s if isinstance(s, str) and s.lstrip().startswith(("=", "+", "-", "@")) else s
                    for s in (r[key] for key in headings)
                ]
            )


def rank(r):
    code = r["code"]
    return (
        r["grade"],
        r["main_public"] != "yes",
        r["dimensions"]["compute"] not in ("单卡实验", "有低资源证据"),
        code["attribution"] != "官方双向确认",
        code["training"] != "yes",
        -len(r["public_experiments"]),
        r["doi"],
    )


def candidate(r):
    code = r["code"]
    sources = [r["url"], r["fulltext"].get("url"), code["url"]]
    sources += [x["url"] for x in code["evidence"].values()]
    sources += [x["url"] for x in code["reverse"]]
    sources += [(x["source"] or {}).get("url") for x in r["datasets"]]
    hw = r["hardware"]
    proof = []
    for k in ("gpu", "gpu_count", "vram", "minimum", "training_memory", "inference_memory", "training_time"):
        for item in hw[k] if hw[k] != "unknown" else []:
            ev = item["evidence"]
            proof.append(str(ev["page_or_section"]) + " · " + ev["snippet"])
    return {
        "分组": r["grade"],
        "中文标题": r["zh"],
        "论文标题": r["title"],
        "DOI": r["doi"],
        "官方代码地址": code["url"] if code["attribution"] in ("官方双向确认", "作者明确提供") else "unknown",
        "归属": code["attribution"],
        "提示": merge(v["snippet"] for v in r["experiments"]["notices"].values()),
        "输入核查": merge(
            x["dataset"] + " " + x.get("inputs", {}).get("status", "unknown")
            for x in r["experiments"]["configurations"]
        ),
        "权重来源": merge(x["weights"] for x in r["experiments"].get("models", [])),
        "关联配置": len(r["experiments"]["configurations"]),
        "训练入口": merge(code["entries"].get("training", [])),
        "评估入口": merge(code["entries"].get("evaluation", [])),
        "实验入口": merge(code["entries"].get("experiment", [])),
        "数据集及地址": merge(
            x["name"] + " " + x["availability"] + " " + (x["source"] or {}).get("download", "")
            for x in r["datasets"]
        ),
        "算力条件": r["dimensions"]["compute"],
        "GPU": merge(values(r, "gpu")),
        "数量": merge(values(r, "gpu_count")),
        "设备显存": merge(values(r, "vram")),
        "训练显存": merge(values(r, "training_memory")),
        "推理显存": merge(values(r, "inference_memory")),
        "最低显存": merge(values(r, "minimum")),
        "算力证据": merge(proof),
        "待核与障碍": merge(r["obstacles"]),
        "推荐理由": code["status"] + "，" + r["dimensions"]["data"] + "，" + r["dimensions"]["compute"],
        "下一步核查": "核对训练和评估参数、数据版本与单卡峰值"
        if r["grade"] == "A"
        else "优先补证 " + merge(r["obstacles"][:2]),
        "证据来源": merge(x for x in sources if x and x != "unknown"),
    }


def compare(out, rows):
    path = out / "baseline-a4/results.json"
    if not path.exists():
        return
    old = {r["doi"]: r for r in json.loads(path.read_bytes())}
    if set(old) != {r["doi"] for r in rows}:
        raise ValueError("DOI sets differ")
    lines = ["# M1.8-A4 → A4.1", "", "|按论文去重|A4|A4.1|变化|", "|---|---:|---:|---:|"]
    before = summary(list(old.values()))
    for k, v in summary(rows).items():
        lines.append(f"|{k}|{before[k]}|{v}|{v - before[k]:+}|")
    lines += [
        "",
        "A4 按依赖字段中保留的清单统计。A4.1 以文件树记录存在性和路径，仅对成功解析的根目录 requirements.txt 统计声明数量。未解析记为 unknown。",
        "",
        "## 分组变化",
        "",
    ]
    for r in rows:
        prev = old[r["doi"]]
        if r["grade"] != prev["grade"]:
            lines.append(
                f"- {r['title']} · {prev['grade']} → {r['grade']} · {r['code']['status']} · {merge(r['public_experiments'])} · {merge(r['obstacles'])}"
            )
    if lines[-1] == "":
        lines.append("无分组变化。")
    lines += [
        "",
        "默认直接读取依赖清单。静态证据只反映已检查的源码路径，不证明模型已加载或数据已通过验证。",
    ]

    def declarations(records):
        return {
            (m["url"], pkg)
            for rec in records
            if isinstance(m := rec["code"].get("dependencies"), dict)
            for pkg in m.get("packages", [])
        }

    prior, current = declarations(old.values()), declarations(rows)
    lines += [
        "",
        "## 依赖核对",
        "",
        f"按清单 URL 和声明原文去重，A4 共 {len(prior)} 条，A4.1 共 {len(current)} 条，新增 {len(current - prior)} 条，缺失 {len(prior - current)} 条。",
        "",
    ]
    for row in rows:
        dep = row["code"]["dependencies"]
        if dep["paths"] and old[row["doi"]]["code"]["dependencies"] == "unknown":
            lines.append(f"- {row['code']['url']} · {merge(dep['paths'])}")
    (out / "comparison.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def plans(out, choices):
    lines = [
        "# 最小实验核查顺序",
        "",
        "执行结果另见 experiment.md。命令按 README 原文摘录，仅作核对，可能缺少工作目录、依赖或前置步骤。先审查外部代码与数据许可。",
    ]
    for r in choices:
        if r["grade"] != "A":
            continue
        code = r["code"]
        exp = r["experiments"]
        lines += [
            "",
            "## " + r["title"],
            "",
            f"[{code['attribution']}]({code['url']}) · [论文]({r['url']})",
            "作者设备 "
            + merge(values(r, "gpu"))
            + " · 设备容量 "
            + merge(values(r, "vram"))
            + " · 明示最低要求 "
            + merge(values(r, "minimum")),
            "待核 " + merge(r["obstacles"]),
            "权重 " + exp["notices"].get("checkpoint", {}).get("snippet", "unknown"),
        ]
        for m in exp.get("models", []):
            lines.append(f"模型 [{m['weights']}]({m['url']}#L{m['line']}) · 加载失败替代方法 {m['fallback']}")
        for k in ("test_selection", "validation_option"):
            if k in exp["notices"]:
                lines.append(k + " · " + exp["notices"][k]["snippet"])
        options = [x for x in exp["configurations"] if x["download"] != "unknown" and x["role"] == "training"]
        if not options:
            lines += [
                "暂无可绑定到数据地址的训练命令。先核对 "
                + merge(code["entries"].get("training", []))
                + " 与 "
                + merge(r["public_experiments"])
                + " 的配置，暂不生成指令。"
            ]
            continue
        x = min(
            options,
            key=lambda v: (
                v["dataset"] not in r["public_experiments"],
                "three-teacher" in v["command"] or "--ablation" in v["command"],
                len(v["entry"].split("/")),
                int(v["horizon"]) if v["horizon"].isdigit() else 99999,
            ),
        )
        lines += [
            f"[{x['dataset']}]({x['download']}) · 子集 {x['subset']} · 预测长度 {x['horizon']} · [命令出处]({x['evidence']['url']})",
            "训练入口 " + x["entry"] + " · 评估入口 " + merge(code["entries"].get("evaluation", [])),
        ]
        check = x.get("inputs", {})
        lines.append("输入核查 " + check.get("status", "unknown"))
        if check.get("required"):
            lines.append(
                f"公开清单 {check['listing']} · 仓库已有 {merge(check['repository_files'])} · 待补 {merge(check['missing'])} · 条件生成 {merge(check['generated'])}"
            )
        for step in workflow(exp["configurations"], x):
            lines += [step.get("stage", step["role"]), "~~~sh", step["command"], "~~~"]
        lines.append("先核实划分、环境和评估协议。脚本可能运行多组实验，所列预测长度只代表其中一组。")
    (out / "reproduction-plans.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def distribution(xs):
    return "、".join(f"{x} × {n}" for x, n in Counter(xs).most_common()) or "无"


def report(rows, folder, logs, elapsed, label, out):
    choices = sorted([r for r in rows if r["grade"] in ("A", "B")], key=rank)
    save_csv(out / "candidates.csv", map(candidate, choices), candidate(rows[0]).keys())
    compare(out, rows)
    plans(out, choices)
    lines = [
        f"# M1.8-A4.1 · {label} · {len(rows)} 篇",
        "",
        "A 类表示优先核查，B 类有部分线索，C 类存在直接阻断证据，D 类信息不足。采集工具不执行训练。独立实验的运行结果见 experiment.md。",
        "",
        "|指标|篇数|比例|",
        "|---|---:|---:|",
    ]
    lines.extend(f"|{k}|{v}|{v / len(rows):.1%}|" for k, v in summary(rows).items())
    lines += [
        "",
        "分组为 " + distribution(r["grade"] for r in rows) + "。",
        "代码归属为 " + distribution(r["code"]["attribution"] for r in rows) + "。",
        "数据状态为 " + distribution(r["dimensions"]["data"] for r in rows) + "。",
        "设备线索为 " + distribution(r["dimensions"]["compute"] for r in rows) + "。",
        "",
        "## 候选",
        "",
        "按分组、主要数据、单卡或低资源证据、反向印证、训练入口、基准数和 DOI 排序。硬件未知仍可入选。优先级仅适合安排调查顺序。",
        "",
    ]
    for i, r in enumerate([r for r in choices if r["grade"] == "A"][:10], 1):
        lines.append(
            f"{i}. [{r['title']}]({r['url']}) · [代码]({r['code']['url']}) · {merge(r['public_experiments'])} · {merge(values(r, 'gpu'))} · {merge(r['obstacles'])}"
        )
    lines += [
        "",
        "## 资源与覆盖",
        "",
        "按论文去重，可多选。名称归一不代表版本相同。",
        "",
        "- 实验数据集 " + distribution(x["name"] for r in rows for x in r["datasets"]),
        "- GPU " + distribution(x for r in rows for x in values(r, "gpu")),
        "- GPU 数量 " + distribution(x for r in rows for x in values(r, "gpu_count")),
        "- 全文版本 " + distribution(r["fulltext"]["version"] for r in rows),
        "- 全文状态 " + distribution(r["fulltext"]["status"] for r in rows),
        "- 补查记录（每篇可多条） "
        + distribution(a["reason"] for r in rows for a in r["fulltext"].get("attempts", [])),
        "",
        "缓存内按 URL 的最后请求状态，包括基线。host paused 是遇限后跳过。成功响应不等于匹配。",
        "",
    ]
    hosts = {}
    for log in logs:
        for url, v in log.items():
            hosts.setdefault(urlsplit(url).hostname, []).append(v["status"])
    for host, data in hosts.items():
        lines.append(
            f"- {host} · {data.count('ok')}/{len(data)} · {distribution(x for x in data if x != 'ok')}"
        )
    root = folder / "cache"
    files = [f for f in root.rglob("*") if f.suffix in (".pdf", ".bin")]
    lines += [
        "",
        f"共缓存 {len(files)} 个响应，{sum(f.stat().st_size for f in files) / 2**20:.2f} MiB。本次命令至导出约 {elapsed:.1f} 秒。没有付费或模型 API 调用。",
    ]
    previous = out / "baseline-a4" / "cache"
    if previous.exists():
        fresh = [f for f in files if not (previous / f.relative_to(root)).exists()]
        lines.append(
            f"新增缓存 {len(fresh)} 个响应，{sum(f.stat().st_size for f in fresh) / 2**20:.2f} MiB。基线 PDF {len(list(previous.rglob('*.pdf')))} 份。新增 PDF {sum(f.suffix == '.pdf' for f in fresh)} 份。"
        )
    notes = out / "review-a4.1.md"
    if notes.exists():
        lines += ["", notes.read_text(encoding="utf-8-sig")]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def package(out):
    # Explicit allowlist. Reject rather than silently shipping contact details.
    contents = {}
    for name in FILES:
        data = (out / name).read_bytes()
        if re.search(
            rb"(?i:[a-z]:[\\/]+(?:users|github)[\\/]|/home/|github_pat_|bearer [\w.-]{16,})|[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}|gh[pousr]_[a-zA-Z0-9]{30}|-----BEGIN .*PRIVATE KEY",
            data,
        ):
            raise ValueError("Review sensitive content in " + name)
        contents[name] = data
    with ZipFile(out / "M1.8-A4.1-review.zip", "w", ZIP_DEFLATED) as z:
        for name, data in contents.items():
            z.writestr(name, data)
