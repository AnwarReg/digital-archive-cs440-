"""Homepage text editors can change, a few times a year.

Each piece has a key and a length limit. Only pieces that differ from the site's original text
are stored; the frontend shows its original text for every other piece.
"""

_MARK, _SHORT, _TITLE, _TEXT = 4, 80, 140, 800

LIMITS: dict[str, int] = {
    # The site's name and tagline, shown at the top and bottom of every public page.
    "site_tagline": _SHORT, "site_mark": _MARK, "site_title": _SHORT, "site_subtitle": _SHORT,
    "footer_credit": _SHORT,
    "hero_eyebrow": _SHORT, "hero_title": _TITLE, "hero_text": _TEXT, "hero_footnote": _SHORT,
    "welcome_eyebrow": _SHORT, "welcome_title": _TITLE, "welcome_text": _TEXT,
    "explore_eyebrow": _SHORT, "explore_title": _TITLE,
    **{f"path{n}_{part}": limit for n in (1, 2, 3)
       for part, limit in (("label", _SHORT), ("title", _TITLE), ("text", _TEXT), ("action", _SHORT))},
    "featured_eyebrow": _SHORT, "featured_title": _TITLE,
    "places_eyebrow": _SHORT, "places_title": _TITLE, "places_text": _TEXT,
}


def clean(texts: dict[str, str]) -> dict[str, str]:
    """Check keys and lengths; a blank piece means "use the original" and is not stored."""
    unknown = sorted(set(texts) - set(LIMITS))
    if unknown:
        raise ValueError(f"Unknown homepage text: {', '.join(unknown)}")
    kept = {}
    for key, value in texts.items():
        # Keep line breaks inside a piece (titles use them), trim around it.
        value = "\n".join(line.rstrip() for line in str(value).strip().splitlines())
        if len(value) > LIMITS[key]:
            raise ValueError(f"{key} is longer than {LIMITS[key]} characters")
        if value:
            kept[key] = value
    return kept
