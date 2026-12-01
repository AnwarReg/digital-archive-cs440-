"""Where each line of a page's transcript was written on the scan.

Text recognition saves every line with its box (and outline) in the page image. When an
editor corrects the transcript, the corrected lines are matched back to those positions so
the reader can still point each line out on the scan:

- a line whose text is unchanged, or edited in place, keeps its position;
- a removed line takes its position with it;
- a new line has no position (it is shown, but cannot be pointed out).
"""
from difflib import SequenceMatcher


def _outline(value) -> list[list[int]] | None:
    if isinstance(value, list) and len(value) >= 3 and all(isinstance(p, list) and len(p) == 2 for p in value):
        return value
    return None


def _bbox(value) -> list[int] | None:
    return value if isinstance(value, list) and len(value) == 4 else None


def lines_from_ocr(ocr_lines: list[dict] | None) -> list[dict]:
    """Recognized lines as {text, bbox, outline}, in reading order; empty lines are left out."""
    lines = []
    for line in ocr_lines or []:
        text = "".join((" " if word.get("space_before") else "") + word.get("text", "")
                       for word in line.get("words", [])).strip()
        bbox = _bbox(line.get("bbox"))
        if text and bbox:
            lines.append({"text": text, "bbox": bbox, "outline": _outline(line.get("outline"))})
    return lines


def corrected_lines(saved: list[dict] | None) -> list[dict]:
    """Saved corrected lines as {text, bbox, outline}; bbox and outline are None for new lines."""
    lines = []
    for line in saved or []:
        text = str(line.get("text", "")).strip()
        if text:
            bbox = _bbox(line.get("bbox"))
            lines.append({"text": text, "bbox": bbox, "outline": _outline(line.get("outline")) if bbox else None})
    return lines


def _pair(old: list[str], new: list[str]) -> list[int | None]:
    """For each new line, the index of the old line it most likely replaces, or None.

    An alignment that keeps order: pairing two lines costs how different their texts are,
    and leaving a line unpaired costs a fixed amount, so similar lines pair up and the
    extra lines (added or removed) are the ones least like anything else.
    """
    gap = 0.5
    n, m = len(old), len(new)
    cost = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(1, n + 1):
        cost[i][0] = i * gap
    for j in range(1, m + 1):
        cost[0][j] = j * gap
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            change = 1 - SequenceMatcher(None, old[i - 1], new[j - 1], autojunk=False).ratio()
            cost[i][j] = min(cost[i - 1][j - 1] + change, cost[i - 1][j] + gap, cost[i][j - 1] + gap)
    pairs: list[int | None] = [None] * m
    i, j = n, m
    while i and j:
        change = 1 - SequenceMatcher(None, old[i - 1], new[j - 1], autojunk=False).ratio()
        if cost[i][j] == cost[i - 1][j - 1] + change:
            pairs[j - 1] = i - 1
            i, j = i - 1, j - 1
        elif cost[i][j] == cost[i - 1][j] + gap:
            i -= 1
        else:
            j -= 1
    return pairs


def align(previous: list[dict], text: str) -> list[dict]:
    """The corrected text's lines, each with the position of the line it replaces, if any."""
    new = [line.strip() for line in text.splitlines() if line.strip()]
    old = [line["text"] for line in previous]
    placed: list[dict] = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        # Unchanged runs keep their lines; inside a changed run, lines pair up by likeness.
        pairs = (list(range(i1, i2)) if tag == "equal"
                 else [None if k is None else i1 + k for k in _pair(old[i1:i2], new[j1:j2])] if tag == "replace"
                 else [None] * (j2 - j1))
        for line, source_index in zip(new[j1:j2], pairs):
            source = previous[source_index] if source_index is not None else None
            placed.append({
                "text": line,
                "bbox": source["bbox"] if source else None,
                "outline": source["outline"] if source else None,
            })
    return placed
