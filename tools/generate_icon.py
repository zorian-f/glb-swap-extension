"""Generate the extension icons.

Renders a shaded isometric cube (the 3D model) on a blue gradient with a green
circular "swap" badge, then downsamples to the sizes Chrome uses.

Run from anywhere:  python tools/generate_icon.py
Outputs:            icons/icon16.png, icon32.png, icon48.png, icon128.png
"""

import math
import os

from PIL import Image, ImageDraw

S = 1024  # supersampled master size
HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, os.pardir, "icons")


def lerp(a, b, t):
    return round(a + (b - a) * t)


def make_master():
    # --- background: vertical blue gradient ---
    bg = Image.new("RGB", (S, S))
    d = ImageDraw.Draw(bg)
    top, bot = (91, 141, 239), (30, 64, 200)  # #5B8DEF -> #1E40C8
    for y in range(S):
        t = y / (S - 1)
        d.line([(0, y), (S, y)],
               fill=(lerp(top[0], bot[0], t), lerp(top[1], bot[1], t), lerp(top[2], bot[2], t)))

    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    img.paste(bg, (0, 0))
    draw = ImageDraw.Draw(img)

    # --- isometric cube ---
    cx, cy = 0.45 * S, 0.40 * S
    rx, ry, sh = 0.26 * S, 0.13 * S, 0.30 * S
    N = (cx, cy - ry)
    E = (cx + rx, cy)
    W = (cx - rx, cy)
    Sm = (cx, cy + ry)
    B = (cx, cy + ry + sh)
    L = (cx - rx, cy + sh)
    Rr = (cx + rx, cy + sh)

    top_col = (255, 255, 255, 255)
    left_col = (183, 205, 245, 255)
    right_col = (140, 170, 226, 255)
    edge = (58, 90, 168, 255)
    ew = max(2, int(0.011 * S))

    draw.polygon([N, E, Sm, W], fill=top_col)
    draw.polygon([W, Sm, B, L], fill=left_col)
    draw.polygon([E, Sm, B, Rr], fill=right_col)
    draw.line([N, E, Sm, W, N], fill=edge, width=ew, joint="curve")
    draw.line([W, Sm, B, L, W], fill=edge, width=ew, joint="curve")
    draw.line([E, Sm, B, Rr, E], fill=edge, width=ew, joint="curve")
    draw.line([Sm, B], fill=edge, width=ew)

    # --- green "swap" badge (bottom-right) ---
    bx, by, br = 0.75 * S, 0.75 * S, 0.17 * S
    draw.ellipse([bx - br - ew, by - br - ew, bx + br + ew, by + br + ew], fill=(28, 50, 146, 255))
    draw.ellipse([bx - br, by - br, bx + br, by + br], fill=(34, 197, 94, 255))  # #22C55E
    draw_sync(draw, bx, by, br * 0.55, br * 0.22, (255, 255, 255, 255))

    # --- round the corners ---
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(0.22 * S), fill=255)
    img.putalpha(mask)
    return img


def draw_sync(draw, cx, cy, radius, w, color):
    """A two-arrow circular swap glyph centred at (cx, cy)."""
    box = [cx - radius, cy - radius, cx + radius, cy + radius]
    for base in (0, 180):
        a0, a1 = base + 35, base + 150
        draw.arc(box, a0, a1, fill=color, width=int(w))
        th = math.radians(a1)
        px, py = cx + radius * math.cos(th), cy + radius * math.sin(th)
        tang = (-math.sin(th), math.cos(th))   # clockwise tangent
        rad = (math.cos(th), math.sin(th))
        hl, hw = w * 1.7, w * 1.15
        tip = (px + tang[0] * hl, py + tang[1] * hl)
        p2 = (px + rad[0] * hw, py + rad[1] * hw)
        p3 = (px - rad[0] * hw, py - rad[1] * hw)
        draw.polygon([tip, p2, p3], fill=color)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    master = make_master()
    for size in (16, 32, 48, 128):
        master.resize((size, size), Image.LANCZOS).save(
            os.path.join(OUT_DIR, f"icon{size}.png"))
    print("wrote icons to", os.path.normpath(OUT_DIR))


if __name__ == "__main__":
    main()
