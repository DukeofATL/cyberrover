"""Rover logo generator.

One geometry source for every logo asset: the in-app SVG paths (src/ui/logoPaths.ts),
the favicon, the design reference SVGs and the PNG app icons.

Mark: a flat Cybertruck wedge on notched rover wheels, wrapped in a tilted Saturn ring.
Three masters:
  large  (192px and up): cyan ring with a thin rose inner band and a faint E-ring blue outer line
  medium (96px):         cyan ring only, stroke 4
  small  (48px and under, topbar, favicon): solid wheels, cyan ring only, stroke 5
Wordmark: ROVER in straight-stroke letters, cap height 11, stroke 2.4, 45 degree chamfers.

Run: python3 design/logo.py   (needs Pillow; writes into src/ui, public and design)
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

C = dict(
    space="#050607",
    ice="#eaf6f4",
    cyan="#34e0d4",
    rose="#f07aa6",
    eblue="#4aa8ff",
)

# ---------- geometry helpers ----------

def area(poly):
    return 0.5 * sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))


def cw(poly):
    """Same winding for every ink polygon, so nonzero fill unions overlaps."""
    return poly if area(poly) > 0 else poly[::-1]


def line_isect(p1, d1, p2, d2):
    den = d1[0] * d2[1] - d1[1] * d2[0]
    if abs(den) < 1e-9:
        return None
    t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / den
    return (p1[0] + t * d1[0], p1[1] + t * d1[1])


def stroke(pts, w):
    """Outline of an open polyline with mitred joins and flat ends."""
    h = w / 2
    segs = []
    for a, b in zip(pts, pts[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        segs.append((a, b, (dx / L, dy / L), (-dy / L, dx / L)))
    left, right = [], []
    for side, out in ((1, left), (-1, right)):
        a, b, d, n = segs[0]
        out.append((a[0] + side * h * n[0], a[1] + side * h * n[1]))
        for (a1, b1, d1, n1), (a2, b2, d2, n2) in zip(segs, segs[1:]):
            p1 = (a1[0] + side * h * n1[0], a1[1] + side * h * n1[1])
            p2 = (a2[0] + side * h * n2[0], a2[1] + side * h * n2[1])
            x = line_isect(p1, d1, p2, d2)
            out.append(x if x else p2)
        a, b, d, n = segs[-1]
        out.append((b[0] + side * h * n[0], b[1] + side * h * n[1]))
    return cw(left + right[::-1])


def clip_box(poly, x0, y0, x1, y1):
    """Sutherland-Hodgman clip against an axis-aligned box: flat terminals on the cap and base lines."""
    def clip(pts, inside, cut):
        out = []
        for i, cur in enumerate(pts):
            prev = pts[i - 1]
            if inside(cur):
                if not inside(prev):
                    out.append(cut(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(cut(prev, cur))
        return out

    def cx(v):
        return lambda p, q: (v, p[1] + (q[1] - p[1]) * (v - p[0]) / (q[0] - p[0]))

    def cy(v):
        return lambda p, q: (p[0] + (q[0] - p[0]) * (v - p[1]) / (q[1] - p[1]), v)

    for inside, cut in (
        (lambda p: p[0] >= x0, cx(x0)),
        (lambda p: p[0] <= x1, cx(x1)),
        (lambda p: p[1] >= y0, cy(y0)),
        (lambda p: p[1] <= y1, cy(y1)),
    ):
        poly = clip(poly, inside, cut)
        if not poly:
            return []
    return cw(poly)


def circle(cx, cy, r, n=96):
    return cw([(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)])


def xf(poly, s=1.0, tx=0.0, ty=0.0):
    return [(x * s + tx, y * s + ty) for x, y in poly]

# ---------- the mark ----------

BODY = [(20, 92), (20, 82), (70, 63), (132, 74), (132, 92), (126, 92), (124, 82), (106, 82), (104, 92),
        (52, 92), (50, 82), (32, 82), (30, 92)]
WHEELS = [(41, 93), (115, 93)]
WHEEL_R = 10.0
HUB_R = 2.5
RING_C = (76.0, 61.0)
RING_ROT = math.radians(-2)
CYAN_RX, CYAN_RY = 70.0, 18.0


def ellipse_pt(t, rx, ry):
    x, y = rx * math.cos(t), ry * math.sin(t)
    c, s = math.cos(RING_ROT), math.sin(RING_ROT)
    return (RING_C[0] + x * c - y * s, RING_C[1] + x * s + y * c)


def ring_band(rx, ry, w, front, n=160):
    """Half of a ring band as a filled outline. Front is the half nearer the viewer (below the major axis)."""
    t0, t1 = (0.0, math.pi) if front else (math.pi, 2 * math.pi)
    ts = [t0 + (t1 - t0) * i / n for i in range(n + 1)]
    outer, inner = [], []
    c, s = math.cos(RING_ROT), math.sin(RING_ROT)
    for t in ts:
        px, py = ellipse_pt(t, rx, ry)
        dx, dy = -rx * math.sin(t), ry * math.cos(t)
        dx, dy = dx * c - dy * s, dx * s + dy * c
        L = math.hypot(dx, dy)
        nx, ny = dy / L, -dx / L
        outer.append((px + nx * w / 2, py + ny * w / 2))
        inner.append((px - nx * w / 2, py - ny * w / 2))
    return cw(outer + inner[::-1])


def rings(master):
    """(colour, rx, ry, width) from outermost to innermost. Offsets keep each gap even all the way round."""
    if master == "large":
        return [("eblue", CYAN_RX + 2.4, CYAN_RY + 2.4, 0.9), ("cyan", CYAN_RX, CYAN_RY, 3.0), ("rose", CYAN_RX - 3.6, CYAN_RY - 3.6, 1.3)]
    if master == "medium":
        return [("cyan", CYAN_RX, CYAN_RY, 4.0)]
    return [("cyan", CYAN_RX, CYAN_RY, 5.0)]


def wheel(cx, cy, notched):
    """Solid disc; the large and medium masters cut six grouser notches (one at 12 o'clock) into the rim."""
    ink = [circle(cx, cy, WHEEL_R)]
    holes = [circle(cx, cy, HUB_R, 48)]
    if notched:
        for k in range(6):
            a = -math.pi / 2 + k * math.pi / 3
            ux, uy = math.cos(a), math.sin(a)
            vx, vy = -uy, ux
            hw, depth = 0.65, 2.0
            r0, r1 = WHEEL_R - depth, WHEEL_R + 1
            holes.append(cw([
                (cx + ux * r0 - vx * hw, cy + uy * r0 - vy * hw),
                (cx + ux * r1 - vx * hw, cy + uy * r1 - vy * hw),
                (cx + ux * r1 + vx * hw, cy + uy * r1 + vy * hw),
                (cx + ux * r0 + vx * hw, cy + uy * r0 + vy * hw),
            ]))
    return ink, holes


def mark_layers(master):
    """Ordered layers: (role, colour, ink polygons, hole polygons). Holes cut only their own layer."""
    rs = rings(master)
    gap = 1.0
    layers = []
    for col, rx, ry, w in rs:
        layers.append(("ring-back", col, [ring_band(rx, ry, w, False)], []))
    # Body, knocked out where the front ring crosses it, so the ring reads in front at any size.
    cut = [ring_band(rx, ry, w + 2 * gap, True) for _, rx, ry, w in rs]
    layers.append(("body", "ice", [cw(BODY)], cut))
    for cx, cy in WHEELS:
        ink, holes = wheel(cx, cy, master != "small")
        layers.append(("wheel", "ice", ink, holes + cut))
    for col, rx, ry, w in rs:
        layers.append(("ring-front", col, [ring_band(rx, ry, w, True)], []))
    return layers

# ---------- the wordmark ----------

CAP, SW, CH = 11.0, 2.4, 2.4  # cap height, stroke, centreline chamfer
H = SW / 2


def letter(ch):
    W = 16.0
    if ch == "R":
        polys = [
            stroke([(H, CAP + 2), (H, H), (W - H - CH, H), (W - H, H + CH), (W - H, 6.6 - CH), (W - H - CH, 6.6), (SW, 6.6)], SW),
            stroke([(9.2, 6.6), (16.6, CAP + 1.2)], SW),
        ]
    elif ch == "O":
        polys = [
            stroke([(H, 6.0), (H, H + CH), (H + CH, H), (W - H - CH, H), (W - H, H + CH), (W - H, 6.0)], SW),
            stroke([(W - H, 5.0), (W - H, CAP - H - CH), (W - H - CH, CAP - H), (H + CH, CAP - H), (H, CAP - H - CH), (H, 5.0)], SW),
        ]
    elif ch == "V":
        polys = [stroke([(0.6, -2.0), (8.0, CAP - 0.9), (15.4, -2.0)], SW)]
    elif ch == "E":
        polys = [
            stroke([(W + 1, H), (H + CH, H), (H, H + CH), (H, CAP - H), (W + 1, CAP - H)], SW),
            stroke([(H, CAP / 2), (13.4, CAP / 2)], SW),
        ]
    return [clip_box(p, 0, 0, W, CAP) for p in polys]


KERN = {"RO": 6.0, "OV": 4.5, "VE": 4.5, "ER": 5.5}


def wordmark():
    out, x = [], 0.0
    word = "ROVER"
    for i, ch in enumerate(word):
        out += [xf(p, 1, x, 0) for p in letter(ch)]
        if i < len(word) - 1:
            x += 16 + KERN[word[i:i + 2]]
    return out, x + 16  # polygons, width

# ---------- output: SVG ----------

def d(poly, nd=2):
    return "M" + " L".join(f"{x:.{nd}f} {y:.{nd}f}" for x, y in poly) + " Z"


def svg_mark(master, tx=0.0, ty=0.0, s=1.0, mono=None, idp="m"):
    """Static SVG for the design files and favicon. Holes are real knockouts via masks."""
    parts, defs = [], []
    for i, (role, col, ink, holes) in enumerate(mark_layers(master)):
        fill = mono or C[col]
        path = " ".join(d(xf(p, s, tx, ty)) for p in ink)
        if holes:
            mid = f"{idp}{i}"
            hp = " ".join(d(xf(p, s, tx, ty)) for p in holes)
            defs.append(f'<mask id="{mid}" maskUnits="userSpaceOnUse" x="-10" y="-10" width="600" height="600">'
                        f'<rect x="-10" y="-10" width="600" height="600" fill="#fff"/><path d="{hp}" fill="#000"/></mask>')
            parts.append(f'<path d="{path}" fill="{fill}" mask="url(#{mid})"/>')
        else:
            parts.append(f'<path d="{path}" fill="{fill}"/>')
    return "".join(defs), "".join(parts)


def write(path, text):
    full = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w") as f:
        f.write(text)


def mark_bbox(master):
    xs, ys = [], []
    for _, _, ink, _ in mark_layers(master):
        for p in ink:
            xs += [q[0] for q in p]
            ys += [q[1] for q in p]
    return min(xs), min(ys), max(xs), max(ys)

# ---------- output: PNG ----------

def render(size, master, s, tx, ty, bg=True, mono=False, ss=6):
    """Rasterise at ss times the size, then downsample. Layers composite in order with true holes."""
    N = size * ss
    k = N / 150.0
    img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    if bg:
        img.paste(Image.new("RGBA", (N, N), C["space"]), (0, 0))
    for role, col, ink, holes in mark_layers(master):
        m = Image.new("L", (N, N), 0)
        dr = ImageDraw.Draw(m)
        for p in ink:
            dr.polygon([(x * k, y * k) for x, y in xf(p, s, tx, ty)], fill=255)
        for p in holes:
            dr.polygon([(x * k, y * k) for x, y in xf(p, s, tx, ty)], fill=0)
        colour = "#ffffff" if mono else C[col]
        img.paste(Image.new("RGBA", (N, N), colour), (0, 0), m)
    return img.resize((size, size), Image.LANCZOS)


def rounded(img, radius_frac=32 / 150):
    """Rounded-square tile for the 'any' purpose icons."""
    N = img.size[0]
    m = Image.new("L", (N * 4, N * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, N * 4 - 1, N * 4 - 1), radius=int(N * 4 * radius_frac), fill=255)
    m = m.resize((N, N), Image.LANCZOS)
    out = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    out.paste(img, (0, 0), m)
    return out


def fit(master, width, cy=75.0):
    """Scale and offsets that centre the mark in a 150 tile at the given width."""
    x0, y0, x1, y1 = mark_bbox(master)
    s = width / (x1 - x0)
    return s, 75 - s * (x0 + x1) / 2, cy - s * (y0 + y1) / 2

# ---------- main ----------

def main():
    # In-app paths: the component colours them from CSS variables, so night mode recolours the mark.
    ts = ["// Generated by design/logo.py. Do not edit by hand: change the generator and run it again.",
          "export type LogoLayer = { role: string; tone: \"ice\" | \"cyan\" | \"rose\" | \"eblue\"; d: string; holes: string };", ""]
    for master in ("large", "medium", "small"):
        x0, y0, x1, y1 = mark_bbox(master)
        rows = []
        for role, col, ink, holes in mark_layers(master):
            rows.append(f'  {{ role: "{role}", tone: "{col}", d: "{" ".join(d(p) for p in ink)}", holes: "{" ".join(d(p) for p in holes)}" }},')
        ts.append(f"export const MARK_{master.upper()} = {{ box: [{x0:.2f}, {y0:.2f}, {x1 - x0:.2f}, {y1 - y0:.2f}] as const, layers: [")
        ts += rows
        ts.append("] as LogoLayer[] };")
        ts.append("")
    wpolys, ww = wordmark()
    ts.append(f"export const WORDMARK = {{ width: {ww:.2f}, height: {CAP}, d: \"{' '.join(d(p) for p in wpolys)}\" }};")
    write("src/ui/logoPaths.ts", "\n".join(ts) + "\n")

    # Lockup: mark over the word, word set to the truck body's width, 14 units apart.
    x0, y0, x1, y1 = mark_bbox("large")
    body_w = 132 - 20
    ws = body_w / ww
    gap = 14.0
    total_h = (y1 - y0) + gap + CAP * ws
    s = min(132 / (x1 - x0), 118 / total_h)
    tx = 75 - s * (x0 + x1) / 2
    ty = 75 - s * total_h / 2 - s * y0
    wx = tx + s * 20
    wy = ty + s * (y1 + gap)
    defs, body = svg_mark("large", tx, ty, s, idp="l")
    word = " ".join(d(xf(p, s * ws, wx, wy)) for p in wpolys)
    write("design/lockup.svg",
          f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" rx="32" fill="{C["space"]}"/>{body}<path d="{word}" fill="{C["ice"]}"/></svg>\n')

    s, tx, ty = fit("large", 128)
    defs, body = svg_mark("large", tx, ty, s, idp="k")
    write("design/mark.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" rx="32" fill="{C["space"]}"/>{body}</svg>\n')
    write("design/icon.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" fill="{C["space"]}"/>{body}</svg>\n')

    s, tx, ty = fit("small", 140)
    defs, body = svg_mark("small", tx, ty, s, idp="f")
    write("public/favicon.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" rx="30" fill="{C["space"]}"/>{body}</svg>\n')

    icons = os.path.join(ROOT, "public", "icons")
    os.makedirs(icons, exist_ok=True)
    s, tx, ty = fit("large", 128)
    rounded(render(512, "large", s, tx, ty)).save(os.path.join(icons, "icon-512.png"))
    rounded(render(192, "large", s, tx, ty)).save(os.path.join(icons, "icon-192.png"))
    s, tx, ty = fit("medium", 128)
    rounded(render(96, "medium", s, tx, ty)).save(os.path.join(icons, "icon-96.png"))
    s, tx, ty = fit("small", 136)
    rounded(render(48, "small", s, tx, ty)).save(os.path.join(icons, "icon-48.png"))
    # Apple touch icon: iOS rounds it itself, so it is full bleed.
    s, tx, ty = fit("large", 124)
    render(180, "large", s, tx, ty).save(os.path.join(icons, "apple-touch-180.png"))
    # Maskable: the truck stays inside the central 60% circle, the ring runs past it on purpose.
    s = 0.70
    tx, ty = 75 - s * 76, 75 - s * 83
    render(512, "large", s, tx, ty).save(os.path.join(icons, "icon-maskable-512.png"))
    # Monochrome for Android themed icons: white ink on transparent, same safe zone.
    render(512, "medium", s, tx, ty, bg=False, mono=True).save(os.path.join(icons, "icon-monochrome-512.png"))
    print("ok", round(ww, 2))


if __name__ == "__main__":
    main()
