#!/usr/bin/env python3
"""Fail if an extension page or script would be blocked by Manifest V3's default CSP
(`script-src 'self'`), or otherwise breaks the store's "no remote/inline code" rules.

Checks extension/*.html for inline <script> blocks, inline event handlers (onclick=…),
javascript: URLs and remote <script src>; checks extension/*.js for eval()/new Function().
Run:  python scripts/check-csp.py   (also part of CI)
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

EXT = Path(__file__).resolve().parent.parent / "extension"
problems = []


class Page(HTMLParser):
    """Reads tags the way a browser does (any case, any spacing, `</script >`), not with regexes."""

    def __init__(self, name):
        super().__init__(convert_charrefs=True)
        self.name = name

    def handle_starttag(self, tag, attrs):
        attrs = {k.lower(): (v or "") for k, v in attrs}
        for k, v in attrs.items():
            if k.startswith("on"):
                problems.append(f"{self.name}: inline event handler {k}= on <{tag}>")
            if k in ("href", "src", "action", "formaction") and re.match(r"(?i)\s*javascript:", v):
                problems.append(f"{self.name}: javascript: URL")
        if tag == "script":
            src = attrs.get("src", "").strip()
            if not src:
                problems.append(f"{self.name}: inline <script> block (move it to a .js file)")
            elif re.match(r"(?i)(https?:)?//", src):
                problems.append(f"{self.name}: remote script {src}")

    handle_startendtag = handle_starttag


for html in sorted(EXT.glob("*.html")):
    page = Page(html.name)
    page.feed(html.read_text(encoding="utf-8"))
    page.close()

for js in sorted(EXT.rglob("*.js")):
    text = js.read_text(encoding="utf-8")
    code = re.sub(r"//.*|/\*.*?\*/", "", text, flags=re.S)
    if re.search(r"\beval\s*\(", code) or re.search(r"\bnew\s+Function\s*\(", code):
        problems.append(f"{js.name}: eval()/new Function() is not allowed")

if problems:
    print("CSP check failed:")
    for p in problems:
        print("  -", p)
    sys.exit(1)
print(f"CSP check OK ({len(list(EXT.glob('*.html')))} pages, {len(list(EXT.glob('*.js')))} scripts)")
