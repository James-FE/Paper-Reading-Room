"""Reconcile byline positions against work authorships, never against current employment."""

import json
import re
import unicodedata
from collections import Counter
from download import work_id

GRADE = {"paper": "A", "event": "B", "preprint": "C", "other": "C"}


def norm(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s.casefold()) if c.isalnum())


def institution_id(org):
    value = org["id"].split("/")[-1]
    if not re.fullmatch("I[0-9]+", value):
        raise ValueError("invalid institution")
    return value


def raw_index(folder, rows):
    wanted = {x["work"] for r in rows for x in r["records"]}
    index = {}
    for file in sorted(folder.glob("*.json")):
        if not re.fullmatch(r"(?:event|venue|gap|extra|url|arx|second|supplement)\d+\.json", file.name):
            continue
        for rec in json.loads(file.read_bytes()).get("results", []):
            if rec["id"] in wanted:
                index[rec["id"]] = [
                    a
                    for a in rec["authorships"]
                    if not re.fullmatch(
                        r"cognitive science society \d{4}", a.get("raw_author_name") or "", re.I
                    )
                ]
    return index


def same_name(name, raw):
    parts = " ".join(reversed(raw.split(";")[0].split(",", 1))).split()
    a, b = name.split(), parts
    if not a or not b:
        return False
    if norm(name) == norm(" ".join(parts)) or sorted(map(norm, a)) == sorted(map(norm, b)):
        return True
    if min(len(a), len(b)) < 2 or norm(a[-1]) != norm(b[-1]):
        return False
    for left, right in zip(a[1:-1], b[1:-1]):
        m, n = norm(left), norm(right)
        if m != n and (min(len(m), len(n)) != 1 or m[:1] != n[:1]):
            return False
    u, v = norm(a[0]), norm(b[0])
    return u == v or (min(len(u), len(v)) == 1 and u[:1] == v[:1])


def associate(r, byline, index):
    names = list(dict.fromkeys(byline))
    if r["byline"] != names:
        raise ValueError("byline changed")
    dup = Counter(map(norm, byline))
    evidence = [[] for _ in names]
    dropped = []
    for version in r["records"]:
        if [a["name"] for a in version["authors"]] != names:
            raise ValueError("author order")
        if version["year"] != int(r.get("year", 2026)) or version["similarity"] < 0.97:
            continue
        raw = index[version["work"]]
        for i, a in enumerate(version["authors"]):
            if not a.get("matched"):
                continue

            def fits(b):
                return same_name(names[i], b["raw_author_name"] or b["author"]["display_name"])

            found = [z for z in raw if fits(z)]
            if (
                dup[norm(names[i])] != 1
                or len(found) != 1
                or sum(
                    same_name(n, found[0]["raw_author_name"] or found[0]["author"]["display_name"])
                    for n in names
                )
                != 1
            ):
                dropped.append(
                    dict(
                        position=i,
                        name=names[i],
                        work=version["work"],
                        reason="ambiguous",
                        raw=a["institutions"],
                    )
                )
                continue
            b = found[0]
            if b["author"]["id"] != a["author"] or {u["id"] for u in b["institutions"]} != {
                o["id"] for o in a["institutions"]
            }:
                dropped.append(dict(position=i, work=version["work"], reason="different authorship"))
                continue
            orgs = {institution_id(o): [o["name"], o.get("country")] for o in a["institutions"]}
            profile = (a.get("author") or "").split("/")[-1]
            raw_text = [
                u["raw_affiliation_string"] for u in b.get("affiliations", []) if not u.get("institution_ids")
            ]
            if a.get("raw_unlinked"):
                raw_text = b.get("raw_affiliation_strings", [])
            evidence[i].append(
                dict(
                    source=work_id(version),
                    grade=GRADE[version["scope"]],
                    orgs=orgs,
                    profile=profile
                    if re.fullmatch("A[0-9]+", profile) and a.get("alignment") != "short_variant"
                    else None,
                    author_id=a["author"],
                    raw=raw_text,
                )
            )
    people = []
    for i, items in enumerate(evidence):
        items.sort(key=lambda x: x["grade"])
        has = [item for item in items if item["orgs"]]
        selected = (has or items or [None])[0]
        flags = []
        if len({x["author_id"] for x in items if x["author_id"]}) > 1:
            flags.append("profile")
        if any(not set(x["orgs"]) & set(y["orgs"]) for x in has for y in has):
            flags.append("conflict")
        elif any(x["orgs"].keys() != selected["orgs"].keys() for x in has):
            flags.append("overlap")
        profile = selected["profile"] if selected and not flags else None
        people.append(
            dict(
                name=names[i],
                positions=[n for n, name in enumerate(byline) if name == names[i]],
                evidence=items,
                flags=flags,
                profile=profile,
                selected=selected,
                supplemented=bool(
                    selected
                    and selected["orgs"]
                    and selected["source"] != work_id(r["records"][0])
                    and "conflict" not in flags
                ),
            )
        )
    return dict(people=people, review=dropped)


def project(result, registry):
    rows = []
    for p in result["people"]:
        s = p["selected"]
        row = None
        if s:
            flags = p["flags"]
            orgs = {} if "conflict" in flags else s["orgs"]
            for k, value in orgs.items():
                if registry.setdefault(k, value) != value:
                    raise ValueError("inconsistent institution")
            if orgs or p["profile"] or flags:
                row = dict(ids=sorted(orgs), work=s["source"], grade=s["grade"])
                if p["profile"]:
                    row["profile"] = p["profile"]
                if flags:
                    row["flags"] = flags
        for pos in p["positions"]:
            while len(rows) <= pos:
                rows.append(None)
            rows[pos] = row
    return rows if any(rows) else []
