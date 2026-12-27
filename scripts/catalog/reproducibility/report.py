"""Generate private review artifacts from the current, offline and baseline rows."""

import csv
import json
import re
from collections import Counter
from urllib.parse import urlsplit
from zipfile import ZipFile, ZIP_DEFLATED

FILES = ("report.md", "comparison.md", "results.json", "results.csv", "candidates.csv")


def summary(rows):
    return {
        "公开全文": sum(r["fulltext"]["status"] == "ok" for r in rows),
        "官方代码（含部分）": sum(
            r["code"]["status"] in ("官方代码已公开", "官方代码部分公开") for r in rows
        ),
        "训练入口": sum(r["code"]["training"] == "yes" for r in rows),
        "识别数据集": sum(bool(r["datasets"]) for r in rows),
        "全部主要数据公开": sum(r["main_public"] == "yes" for r in rows),
        "至少一个公开实验数据集": sum(
            any(x["availability"] in ("public mirror", "public_verified") for x in r["datasets"])
            for r in rows
        ),
        "GPU 型号": sum(bool(values(r, "gpu")) for r in rows),
        "训练时间": sum(bool(values(r, "training_time")) for r in rows),
        "优先调查": sum(r["category"] == "优先调查" for r in rows),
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
            writer.writerow(
                [
                    "'" + s if isinstance(s, str) and s.lstrip().startswith(("=", "+", "-", "@")) else s
                    for s in r.values()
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
    base = out / "baseline" / "results.json"
    if not base.exists():
        return
    lines = [
        "# M1.8-A → M1.8-A2",
        "",
        "每个 DOI 只计一次。离线列使用原缓存和新规则。后两列分别为离线减基线、最终减离线。",
        "",
        "|指标|M1.8-A|M1.8-A2|变化|离线|规则净变化|补证净变化|",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]

    def load(path):
        data = json.loads(path.read_bytes())
        if sorted(r["doi"] for r in data) != sorted(r["doi"] for r in rows):
            raise ValueError("DOI sets differ")
        return summary(data)

    a = load(base)
    offline = out / "offline.json"
    b = load(offline) if offline.exists() else {}
    for k, v in summary(rows).items():
        delta = f"{b[k]}|{b[k] - a[k]:+}|{v - b[k]:+}" if b else "—|—|—"
        lines.append(f"|{k}|{a[k]}|{v}|{v - a[k]:+}|{delta}|")
    lines += [
        "",
        "基线的至少一个公开数据集按实际使用列表中 public mirror 重计。新版仅计 public_verified，原始源和公开镜像分列。两者都不保证作者使用同一划分。",
        "规则变化包括放宽单基准判断、收紧代码与数据归属、区分实验设备和最低要求。新增证据来自新链接、文件清单、脚本正文和补查全文。净变化可能掩盖方向相反的个案。",
    ]
    (out / "comparison.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def distribution(xs):
    return "、".join(f"{x} × {n}" for x, n in Counter(xs).most_common()) or "无"


def report(rows, folder, logs, elapsed, label, out):
    choices = sorted([r for r in rows if r["grade"] in ("A", "B")], key=rank)
    save_csv(out / "candidates.csv", map(candidate, choices), candidate(rows[0]).keys())
    compare(out, rows)
    lines = [
        f"# M1.8-A2 · {label} · {len(rows)} 篇",
        "",
        "A 类表示优先核查，B 类有部分线索，C 类存在直接阻断证据，D 类信息不足。没有运行训练或确认复现成功。",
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
    inventory = out / "baseline" / "inventory.json"
    if inventory.exists():
        old = json.loads(inventory.read_bytes())
        fresh = [f for f in files if str(f.relative_to(root)) not in old]
        prev = [f for f in old if f.endswith(".pdf")]
        matched = sum(
            r["fulltext"].get("url")
            in {
                x["fulltext"].get("url")
                for x in json.loads((out / "baseline/results.json").read_bytes())
                if x["fulltext"]["status"] == "ok"
            }
            for r in rows
        )
        lines += [
            f"基线成功全文复用 {matched}/{len(prev)}（{matched / max(1, len(prev)):.1%}，复用解析文本）。新增缓存 {len(fresh)} 个响应，含 {sum(f.suffix == '.pdf' for f in fresh)} 份 PDF，共 {sum(f.stat().st_size for f in fresh) / 2**20:.2f} MiB，未计被拒或未缓存流量。"
        ]
    notes = out / "review-a2.md"
    if notes.exists():
        lines += ["", notes.read_text(encoding="utf-8-sig")]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf8")


def package(out):
    # Explicit allowlist. Reject rather than silently shipping contact details.
    contents = {}
    for name in FILES:
        data = (out / name).read_bytes()
        if re.search(
            rb"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}|gh[pousr]_[a-zA-Z0-9]{30}|-----BEGIN .*PRIVATE KEY", data
        ):
            raise ValueError("Review sensitive content in " + name)
        contents[name] = data
    with ZipFile(out / "M1.8-A2-review.zip", "w", ZIP_DEFLATED) as z:
        for name, data in contents.items():
            z.writestr(name, data)
