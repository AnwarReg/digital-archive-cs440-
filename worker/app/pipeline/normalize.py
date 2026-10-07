import unicodedata
import json
from pathlib import Path

_LONG_S = str.maketrans({'ſ': 's'})


def load_replacement_map(path: Path | None = None) -> dict[str, str]:
    if path is None:
        path = Path(__file__).parent.parent.parent.parent / 'normalize_map.json'
    if not path.exists():
        return {}
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def normalize(text: str, replacement_map: dict[str, str] | None = None) -> str:
    text = unicodedata.normalize('NFC', text)
    text = text.translate(_LONG_S)
    if replacement_map:
        for src, dst in replacement_map.items():
            text = text.replace(src, dst)
    return text
