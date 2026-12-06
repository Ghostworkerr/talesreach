# Writes tools/maps/tile-colours.json: the average colour and coverage of every tile in the two
# map tilesets, so build-chunks.mjs can paint a small colour picture of each map for the mini-map.
# Run once (or if a tileset changes): python tools/maps/tile-colours.py
import json, os
from PIL import Image

here = os.path.dirname(os.path.abspath(__file__))
art = os.path.join(here, "..", "..", "assets", "art")
sheets = [("rpg", "kenney-roguelike-rpg/roguelikeSheet_transparent.png", 1), ("indoor", "kenney-roguelike-indoors/roguelikeIndoor_transparent.png", 1768)]
out = {}
for name, path, first in sheets:
    im = Image.open(os.path.join(art, path)).convert("RGBA")
    cols = (im.width + 1) // 17
    rows = (im.height + 1) // 17
    for i in range(cols * rows):
        x, y = (i % cols) * 17, (i // cols) * 17
        px = [p for p in im.crop((x, y, x + 16, y + 16)).get_flattened_data() if p[3] > 0] if hasattr(im, "get_flattened_data") else [p for p in im.crop((x, y, x + 16, y + 16)).getdata() if p[3] > 0]
        if not px:
            continue
        r = sum(p[0] for p in px) // len(px)
        g = sum(p[1] for p in px) // len(px)
        b = sum(p[2] for p in px) // len(px)
        out[first + i] = [r, g, b, round(len(px) / 256, 2)]
with open(os.path.join(here, "tile-colours.json"), "w") as f:
    json.dump(out, f, separators=(",", ":"))
print(len(out), "tiles")
