"""Conservative English section extraction. Missing boundaries stay private."""

import hashlib
import re
from collections import Counter
from xml.etree import ElementTree as ET


def digest(b):
    return hashlib.sha256(b).hexdigest()


def space(text):
    return " ".join(text.split())


INTRO = r"(?:introduction(?: and background)?|background and introduction)"
END = r"(?:(?:discussion and )?conclusions?(?: and (?:future (?:work|directions)|discussion|outlook))?)"
NUMBER = r"(?:\d+(?:\.\d+)*[.)]?\s*|[IVX]+\.\s+)?"
STOP = r"(?:related work|background|prior work|theoretical background|the current study|methodology|(?:general |data and )?methods?|materials (?:and|&) methods|experiments?|study 1|experiment 1(?:\s*:.*)?|model description|model architecture|data and models|experimental setup|datasets?|task description)"
TAIL = r"(?:acknowledg(?:e)?ments?|references|bibliography|appendix(?: [A-Z])?|(?:ethical |broader )?impact(?: statement)?|limitations?(?: and .+)?|ethics statement|author contributions|data availability|supplementary material)"


def heading(s):
    for key, pat in [("intro", INTRO), ("conclusion", END)]:
        if re.fullmatch(NUMBER + pat + r":?", space(s).replace("&", "and"), re.I):
            return key


# A marker alone is not permission to delete a sentence. Only join broken
# prose when the entire intervening note and both sides can be identified.
MARK = r"(?:[*†‡✉⁎]+|\^\([*†‡]+\))"
CREDIT = r"(?:corresponding authors?|equal contribution|these authors contributed equally(?: to this work)?)"
NOTE = re.compile(rf"\s*{MARK}\s*{CREDIT}\.?\s*$", re.I)
LABEL = r"(?:fig(?:ure)?\.?|table)\s*\d+[a-z]?"
CAPTION = re.compile(rf"(?:\b{LABEL}\s*(?:[|:—–])|^{LABEL}\.(?=\s+\S))", re.I)


def contamination(paragraphs):
    issues = []
    for p in paragraphs:
        if CAPTION.search(p):
            issues.append("caption")
        if (
            re.search(rf"{MARK}\s*{CREDIT}\b", p, re.I)
            or re.fullmatch(rf"(?:{CREDIT}[.:]?|{MARK})", p, re.I)
            or re.search(rf"(?:^|[.!?]\s+){CREDIT}(?:\s*:|\.$)", p, re.I)
            or re.search(r"(?:^|\s)[†‡✉⁎]+(?:\s|$)|\s\*+$", p)
        ):
            issues.append("author note")
        if re.search(r"\b\d{4}[A-Z][a-z]+ et al\.|;;\s*[A-Z][a-z]+ et al\.", p):
            issues.append("broken citations")
    return list(dict.fromkeys(issues))


def join_notes(paragraphs):
    clean = []
    for p in paragraphs:
        if clean and re.match("[a-z]", p):
            prev = clean[-1]
            start = NOTE.search(prev)
            prefix = prev[: start.start()].rstrip() if start else ""
            if prefix and re.search(r"[a-z0-9)]$", prefix):
                clean[-1] = prefix + " " + p
                continue
            if (
                len(clean) > 1
                and re.search(r"[a-z]$", clean[-2])
                and (
                    NOTE.fullmatch(prev)
                    or re.fullmatch(
                        r"Code for [^.!?]{1,150} available at: (?:https?://)?github\.com/\S+\.", prev
                    )
                )
            ):
                clean.pop()
                clean[-1] += " " + p
                continue
        clean.append(p)
    return clean


def assess(title, paragraphs, bounded):
    if not bounded or not heading(title) or not paragraphs:
        return "review", ["boundary"]
    text = " ".join(paragraphs)
    severe = contamination(paragraphs)
    minor = []
    if not (55 if heading(title) == "conclusion" else 110) <= len(text.split()) <= 2200:
        severe.append("length")
    if re.search(
        r"(?i)\b(?:abstract|references|bibliography|keywords|author contributions)\s*[:：]|[\w.+-]+@[\w.-]+\.\w+|arXiv:\d{4}|doi\.org/",
        text,
    ):
        severe.append("front/back matter")
    if re.search(r"(?i)(?:\b[A-Z][a-z-]+, [A-Z]\.(?:,| &| \() .{0,120}\(\d{4}\)\.)", text):
        severe.append("bibliography")
    if re.search(r"[\ufffd\x00-\x08]|[^\s]{52,}", text) or len(re.findall(r"\b[A-Za-z]{24,}\b", text)) > 1:
        severe.append("encoding")
    if len({p for p in paragraphs if len(p) > 45}) != sum(len(p) > 45 for p in paragraphs):
        severe.append("duplicate")
    if re.search(r"Acknowledg(?:e)?ments?\b|https?://|[^\s]@[^\s]", text):
        severe.append("footnote or credits")
    if re.search(r"(?i)\b(?:model|method)\s+accuracy\b|(?:\d+\.\d+\s+){4}", text):
        severe.append("layout")
    if not re.search(r'[.!?。][)\]”"’\d]*$', text):
        severe.append("unfinished")
    if re.search(r"^(?:[a-z]{1,3} |[,;.)])", text) or re.search(
        r"\bfoot_\d+|\b(?:Table|Figure) \d+\.\d+|\w{26,}", text
    ):
        minor.append("format")
    if re.search(r"[\u2200-\u22ff\U0001d400-\U0001d7ff]|[=∑]{2}", text):
        minor.append("math")
    if re.search(r"[a-z]{4}[A-Z][a-z]{4}", text) and len(re.findall(r"[a-z]{4}[A-Z][a-z]{4}", text)) > 5:
        minor.append("joined words")
    return ("review" if severe else "preview" if minor else "ready"), severe + minor


def inline(el):
    if el.tag == "formula":
        return " [formula] "
    if el.tag == "note":
        return " [footnote] "
    body = el.text or ""
    for c in el:
        body += inline(c) + (c.tail or "")
        if c.tag in ("s", "p", "item"):
            body += " "
    if el.tag == "hi" and el.get("rend") in ("sup", "superscript", "sub", "subscript"):
        return ("^" if el.get("rend").startswith("sup") else "_") + "(" + body + ")"
    if el.tag == "item":
        return "• " + body
    return body


def blocks(d):
    for child in d:
        if child.tag in ("p", "formula", "item"):
            yield space(inline(child))
        elif child.tag == "div":
            if child.find("head") is not None:
                yield space(inline(child.find("head")))
            yield from blocks(child)
        elif child.tag == "list":
            yield from blocks(child)


def xml_sections(data):
    if b"<!DOCTYPE" in data:
        raise ValueError("doctype")
    doc = ET.fromstring(data)
    for node in doc.iter():
        node.tag = node.tag.split("}")[-1]
    body = doc.find(".//body")
    if body is None:
        raise ValueError("body")
    for n, div in enumerate(body.iter("div"), 1):
        h = div.find("head")
        title = space(inline(h)) if h is not None else ""
        if heading(title):
            yield title, join_notes([p for p in blocks(div) if p]), f"TEI · div {n}", True


def prose(lines):
    paragraphs = []
    for n, line in enumerate(lines):
        if (
            not paragraphs
            or (re.search(r'[.!?][)”"]?$', lines[n - 1]) and len(lines[n - 1]) < 47)
            or line.startswith("•")
            or CAPTION.match(line)
        ):
            paragraphs.append(line)
        elif paragraphs[-1].endswith("-") and line[0].islower():
            # Preserve compounds when the hyphenation is ambiguous.
            prefix = paragraphs[-1].split()[-1].lower()
            keep = prefix in (
                "cross-",
                "human-",
                "self-",
                "non-",
                "in-",
                "pre-",
                "well-",
                "multi-",
                "fine-",
                "out-",
            )
            paragraphs[-1] = paragraphs[-1].removesuffix("" if keep else "-") + line
        else:
            paragraphs[-1] += " " + line
    return paragraphs


def pdf_sections(pages):
    # The cached parser preserves the PDF text stream. Do not reorder suspicious columns.
    counts = Counter(
        space(s) for p in pages for s in set(p.splitlines()[:2] + p.splitlines()[-2:]) if len(s) > 8
    )
    lines = []
    for i, page in enumerate(pages, 1):
        # Numbered ethics note between two halves of a hyphenated word.
        if i < len(pages) and re.match(r"[a-z]", pages[i].lstrip()):
            note = re.search(
                r"(?<=[a-z]-)\n\d{1,2}\s*(?:This |The |Our )?(?:study|research|experiment|data|code)\b.{1,350}\.\s*$",
                page,
                re.S | re.I,
            )
            if note and re.search(
                r"(?i)\b(?:IRB|ethics committee|institutional review board|preregistered)\b", space(note[0])
            ):
                page = page[: note.start()]
        for raw in page.splitlines():
            line = space(raw)
            if not line or re.match(r"^(?:arXiv:|(?:Page )?\d{1,3}$)", line) or counts[line] >= 3:
                continue
            glued = re.match(
                r"^(" + NUMBER + "(?:" + INTRO + "|" + END + r"))(?:\s*:\s*|\s{2,})(?=[A-Z])", raw.strip(), re.I
            )
            if glued and not heading(line):
                lines.append((i, space(glued[1])))
                line = space(raw.strip()[glued.end() :])
            lines.append((i, line))
    for pos, (page, title) in enumerate(lines):
        kind = heading(title)
        if not kind or (kind == "intro" and page > 3):
            continue
        number = re.match(r"^(\d+)[.)]?\s+", title)
        frag = []
        last = page
        stop = False
        for at, line in lines[pos + 1 :]:
            if kind == "conclusion" and re.match(r"^Acknowledg(?:e)?ments?[.:] ", line):
                stop = True
                break
            if len(line) < 84 and (
                re.fullmatch(NUMBER + (STOP if kind == "intro" else TAIL), line, re.I)
                or (number and re.match(r"^" + str(int(number[1]) + 1) + r"\.?\s+[A-Z]", line))
            ):
                stop = True
                break
            if (
                heading(line)
                or re.fullmatch(r"(?i)(?:abstract|references|results|discussion|appendix)", line)
                or at > page + 5
            ):
                break
            frag.append(line)
            last = at
        if any(
            re.search(r"\w\s{6,}\w", s)
            for p in pages[page - 1 : last]
            for s in p.splitlines()
            if space(s) in frag
        ):
            stop = False
        if sum(len(line) > 32 and len(line.split()) <= 2 for line in frag) > 1:
            stop = False
        yield title, join_notes(prose(frag)), f"PDF · p. {page}" + (f"–{last}" if last != page else ""), stop


def section(pid, src, part):
    title, paras, locator, bounded = part
    status, issues = assess(title, paras, bounded)
    kind = heading(title)
    fingerprint = digest("\n\n".join(paras).encode())
    sid = f"{pid}/{kind}"
    return dict(
        id=sid,
        kind=kind,
        title=title,
        source=src,
        locator=locator,
        status=status,
        issues=issues,
        fingerprint=fingerprint,
        paragraphs=[
            dict(id=f"{sid}/{i}", en=p, hash=digest(p.encode()), zh=None, translation="pending")
            for i, p in enumerate(paras, 1)
        ],
    )
