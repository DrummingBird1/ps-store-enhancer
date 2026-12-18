# Scale the 1.5x captures to 1280x800 and the 2x tiles to their size, into the repo's per-language folders.
import sys, os
from PIL import Image
shots, tiles, repo = sys.argv[1:4]
langs = sys.argv[4:]
NAMES = {"1-verdict": "1-buy-or-wait", "2-target": "2-price-target", "3-list": "3-full-list", "4-badges": "4-search-badges", "5-pc": "5-pc-comparison"}
for L in langs:
    d = os.path.join(repo, "store-assets", "screenshots", L); os.makedirs(d, exist_ok=True)
    for a, b in NAMES.items():
        Image.open(os.path.join(shots, f"{L}-{a}.png")).convert("RGB").resize((1280, 800), Image.LANCZOS).save(os.path.join(d, b + ".png"), optimize=True)
    d = os.path.join(repo, "store-assets", "promo", L); os.makedirs(d, exist_ok=True)
    for n, s in [("marquee-tile-1400x560", (1400, 560)), ("small-tile-440x280", (440, 280))]:
        Image.open(os.path.join(tiles, f"{L}-{n}@2x.png")).convert("RGB").resize(s, Image.LANCZOS).save(os.path.join(d, n + ".png"), optimize=True)
    print(L, "ok")
