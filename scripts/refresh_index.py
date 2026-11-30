"""Build a local search index from Shimano's English directory and original charts."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup


DIRECTORY = "https://productinfo.shimano.com/en/compatibility"
CHART_ID = re.compile(r"C-\d+")
CHART_PATH = re.compile(r"/en/compatibility/(C-\d+)(?:#(C-\d+))?")
MODEL = re.compile(r"[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+", re.I)
MODEL_TOKEN = re.compile(r"(?<![\w-])[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?![\w-])")
RATIO = re.compile(r"\d{1,2}-\d{1,2}T")
FOOTNOTE = re.compile(r"\*\s*\d+")
MARK = {"✔": "listed", "✓": "listed", "Standard": "standard", "Option": "option",
        "-": "dash", "–": "dash", "—": "dash"}


def label(node):
    return " ".join(node.get_text(" ", strip=True).split())


def get_page(url, cache_dir):
    name = url.rsplit("/", 1)[1] if url != DIRECTORY else "directory"
    path = cache_dir / (name + ".html") if cache_dir else None
    if path and path.exists():
        return BeautifulSoup(path.read_text(encoding="utf-8"), "html.parser")
    request = Request(url, headers={"User-Agent": "ALLTOO-Shimano-Chart-Locator/2.0"})
    with urlopen(request, timeout=20) as response:
        if urlsplit(response.url).hostname != "productinfo.shimano.com":
            raise ValueError(f"Unexpected redirect: {response.url}")
        raw = response.read(10_000_001)
    if len(raw) > 10_000_000:
        raise ValueError(f"Page exceeds download cap: {url}")
    if path:
        path.write_bytes(raw)
    return BeautifulSoup(raw, "html.parser")


def directory(page):
    groups = {}
    for card in page.select("main .bg-card"):
        heading = card.find(recursive=False)
        for anchor in card.select("a[href]"):
            hit = CHART_PATH.fullmatch(anchor["href"])
            if not hit:
                continue
            parent, child = hit.groups()
            if parent not in groups:
                groups[parent] = {"id": parent, "category": label(heading), "sections": []}
            item = groups[parent]
            name = label(anchor)
            if child and child not in item["sections"]:
                item["sections"].append(child)
            if not child and name and name != parent:
                item.setdefault("label", name)
    if len(groups) < 40 or any("label" not in x for x in groups.values()):
        raise ValueError("The directory structure has changed; inspect before refreshing")
    return list(groups.values())


def product_codes(page):
    for anchor in page.select('a[href^="/en/product/"]'):
        value = urlsplit(anchor["href"]).path.removeprefix("/en/product/").upper()
        if MODEL.fullmatch(value) and any(char.isdigit() for char in value):
            yield value


def from_text(value, prefixes):
    return {match.group() for match in MODEL_TOKEN.finditer(value)
            if match.group().split("-", 1)[0] in prefixes and any(c.isdigit() for c in match.group())}


def exact_codes(text, prefix):
    """Read explicit model lists, with optional footnote markers, without guessing suffixes."""
    text = FOOTNOTE.sub("", text)
    tokens = [part for part in re.split(r"[\s/,]+", text.strip()) if part]
    if tokens and all(part.upper().startswith(prefix + "-") and MODEL.fullmatch(part) for part in tokens):
        return [part.upper() for part in tokens]
    return []


def grid(table):
    """Return a rectangular grid of cell identities, preserving rowspan and colspan."""
    cells = {}
    rows = [row for row in table.find_all("tr") if row.find_parent("table") is table]
    for i, row in enumerate(rows):
        col = 0
        for cell in row.find_all(["th", "td"], recursive=False):
            while (i, col) in cells:
                col += 1
            width = int(cell.get("colspan", "1"))
            height = int(cell.get("rowspan", "1"))
            for r in range(i, i + height):
                for c in range(col, col + width):
                    if (r, c) in cells:
                        raise ValueError("Overlapping table cells")
                    cells[r, c] = cell
            col += width
    if not cells:
        return []
    width = 1 + max(col for _, col in cells)
    return [[label(cells[i, c]) if (i, c) in cells else "" for c in range(width)] for i in range(len(rows))]


def markings(table, section, number, chart):
    rows = grid(table)
    if not rows:
        return
    header = "Gear teeth" if chart == "C-254" else "Model No."
    heading = next((i for i, row in enumerate(rows) if header in row), None)
    if heading is None:
        return
    column_prefixes = {"C-157": ("SL",), "C-744": ("SW",), "C-421": ("SW", "SC"),
                       "C-192": ("BP",), "C-254": ("RD",)}[chart]
    row_prefix = "BR" if chart == "C-192" else "BL"
    expected = {"standard", "option", "dash"} if chart == "C-192" else {"listed", "dash"}
    for col in range(len(rows[heading])):
        headers = [(i, rows[i][col], models) for i in range(heading, min(heading + 2, len(rows)))
                   for prefix in column_prefixes if (models := exact_codes(rows[i][col], prefix))]
        if not headers:
            continue
        hi, model_header, column_codes = headers[0]
        for i, row in enumerate(rows[hi + 1:], hi + 1):
            cell = row[col]
            mark = MARK.get(FOOTNOTE.sub("", cell).strip())
            if mark not in expected:
                continue
            row_codes = [row[0]] if chart == "C-254" and RATIO.fullmatch(row[0]) else (
                exact_codes(row[0 if chart != "C-157" else 1], row_prefix) if chart != "C-254" else [])
            if not row_codes:
                continue
            conditions = []
            if chart == "C-254":
                for r in range(hi + 1, i):
                    if RATIO.fullmatch(rows[r][0]):
                        break
                    value = rows[r][col]
                    if value and value != "-" and value not in conditions:
                        conditions.append(value)
            notes = sorted(set(FOOTNOTE.findall(model_header + " " + cell + " " + " ".join(row[:2]))))
            if notes:
                conditions.append("Shimano footnote " + ", ".join(notes))
            for model in column_codes:
                for left in row_codes:
                    yield [left, model, mark, section, number, " · ".join(conditions)]


def rotors(table, section, number):
    rows = grid(table)
    if len(rows) < 3 or rows[0][:3] != ["Brake caliper", "Brake pad material", "Pad type"]:
        return
    heading = table.find_previous(["h2", "h3", "h4", "h5"])
    thickness = label(heading) if heading else ""
    if thickness not in {"2.2 mm thickness rotor", "Standard thickness rotor"}:
        raise ValueError(f"Unknown rotor thickness heading: {thickness}")
    for row in rows[2:]:
        for col in range(3, len(row)):
            diameter = rows[1][col]
            if not re.fullmatch(r"\d{3} mm", diameter):
                continue
            for caliper in exact_codes(row[0], "BR"):
                for prefix in ("RT", "SM"):
                    for rotor in re.finditer(r"(?<![\w-])(" + prefix + r"-(?:RT)?[A-Z0-9]+(?:-[A-Z0-9]+)*)(?![\w-])((?:\s*\*\s*\d+)*)", row[col]):
                        model = rotor[1]
                        if not model.startswith(("RT-", "SM-RT")):
                            continue
                        model_pattern = r"(?<![\w-])" + re.escape(caliper) + r"(?![\w-])((?:\s*\*\s*\d+)*)"
                        qualifier = re.search(model_pattern, row[0])
                        refs = FOOTNOTE.findall(rotor[2] + (qualifier[1] if qualifier else ""))
                        conditions = [diameter, thickness, row[1] + " pads"]
                        if refs:
                            conditions.append("Shimano footnote " + ", ".join(dict.fromkeys(refs)))
                        yield [caliper, model, "listed", section, number, " · ".join(conditions)]


def scan(chart, page, prefixes):
    blocks = page.select("[block-id]")
    root_id = chart["id"]
    if root_id not in {block.get("block-id") for block in blocks}:
        raise ValueError(f"No chart content for {root_id}")
    sections = []
    facts = []
    for block in blocks:
        sid = block["block-id"]
        if not CHART_ID.fullmatch(sid) or block.get("id") != sid:
            continue
        heading = block.find(["h2", "h3", "h4"])
        title = re.sub(r"\s+C-\d+$", "", label(heading)) if heading else sid
        model_names = set(product_codes(block))
        model_names.update(from_text(block.get_text(" ", strip=True), prefixes))
        topics = [label(node) for node in block.find_all(["h3", "h4", "h5"])
                  if node is not heading and label(node)]
        refs = {node["data-page-cid"] for node in block.select("[data-page-cid]")
                if CHART_ID.fullmatch(node["data-page-cid"])}
        sections.append({"id": sid, "label": title, "models": sorted(model_names),
                         "topics": topics, "references": sorted(refs),
                         "tables": len(block.select("table")), "diagrams": len(block.select("svg, img"))})
        for number, table in enumerate(block.select("table"), 1):
            if root_id in {"C-157", "C-744", "C-421", "C-192", "C-254"}:
                facts.extend(markings(table, sid, number, root_id))
            elif root_id == "C-461":
                facts.extend(rotors(table, sid, number))
    found = {part["id"] for part in sections}
    if missing := set(chart["sections"]) - found:
        raise ValueError(f"Missing {root_id} chart anchors: {sorted(missing)}")
    models = set(product_codes(page))
    models.update(model for part in sections for model in part["models"])
    return {**chart, "models": sorted(models), "scan": "ok", "contents": sections}, facts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Candidate snapshot path")
    parser.add_argument("--cache-dir", type=Path, help="Optional local source cache for debugging parser changes")
    args = parser.parse_args()
    if args.cache_dir:
        args.cache_dir.mkdir(parents=True, exist_ok=True)
    charts = directory(get_page(DIRECTORY, args.cache_dir))
    with ThreadPoolExecutor(max_workers=4) as pool:
        def download(chart):
            return get_page(DIRECTORY + "/" + chart["id"], args.cache_dir)
        pages = list(pool.map(download, charts))
    prefixes = {value.split("-", 1)[0] for page in pages for value in product_codes(page)}
    scanned, facts = zip(*(scan(chart, page, prefixes) for chart, page in zip(charts, pages)))
    entries = sorted({tuple(fact) for group in facts for fact in group})
    result = {"source": DIRECTORY, "checked": datetime.now(ZoneInfo("America/Los_Angeles")).date().isoformat(),
              "charts": scanned, "matrix": entries}
    with args.output.open("x", encoding="utf-8") as file:
        json.dump(result, file, indent=2, ensure_ascii=False)
        file.write("\n")
    models = {model for chart in scanned for model in chart["models"]}
    print(f"{len(scanned)} charts; {sum(len(c['contents']) for c in scanned)} sections; "
          f"{len(models)} model identifiers; {len(entries)} table entries")


if __name__ == "__main__":
    main()
