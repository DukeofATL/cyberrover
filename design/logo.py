"""Rover logo generator.

One geometry source for every logo asset: the in-app SVG paths (src/ui/logoPaths.ts),
the favicon, the design reference SVGs and the PNG app icons.

Mark: a flat Cybertruck wedge on notched rover wheels inside a wide Saturn ring tilted 9 degrees.
The ring passes behind the cab and in front of the body, and both wheels sit on top of it.
Three masters:
  large  (192px and up): two cyan bands split by a Cassini gap, a thin rose inner band, a faint E-ring blue outer line
  medium (96px):         one cyan band
  small  (48px and under, topbar, favicon): solid wheels, one heavier cyan band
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
# Saturn ring, direction A "ringed planet" (picked Dec 7 2026): tilted 9 degrees rising right, wide and thin.
# Openness (ry / rx) stays near 0.17: any rounder and the back arc rises above the roof and reads as a halo.
RING_C = (80.0, 78.7)
RING_ROT = math.radians(-9)
CYAN_RX, CYAN_RY = 82.0, 13.9


def ellipse_pt(t, rx, ry):
    x, y = rx * math.cos(t), ry * math.sin(t)
    c, s = math.cos(RING_ROT), math.sin(RING_ROT)
    return (RING_C[0] + x * c - y * s, RING_C[1] + x * s + y * c)


# Each band is (colour, out, in): offsets from the cyan centreline ellipse, measured at the ring's ends.
# At the front and back the offsets are scaled by FLARE, so the ring is widest at its ends and thins toward
# the viewer, like a projected disc. FLARE 1.0 would be an even stroke all the way round.
BANDS = dict(
    large=[("eblue", 9.2, 8.2),    # faint E ring, well outside
           ("cyan", 4.0, 0.7),     # A ring
           ("cyan", -0.7, -5.0),   # B ring, with the Cassini division between the two cyan bands
           ("rose", -6.6, -8.0)],  # C ring, thin, inside
    medium=[("cyan", 3.2, -3.6)],
    small=[("cyan", 3.6, -3.6)],
)
FLARE = dict(large=0.25, medium=0.55, small=0.7)
BODY_GAP = dict(large=1.0, medium=1.4, small=2.2)   # clearance where the ring meets the body
WHEEL_GAP = dict(large=1.4, medium=1.8, small=2.4)  # clearance cut around each wheel


def ellipse_half(a_o, b_o, a_i, b_i, front, n=220):
    """Region between two co-centred, co-rotated ellipses: front (nearer the viewer) or back half."""
    t0, t1 = (0.0, math.pi) if front else (math.pi, 2 * math.pi)
    ts = [t0 + (t1 - t0) * i / n for i in range(n + 1)]
    return cw([ellipse_pt(t, a_o, b_o) for t in ts] + [ellipse_pt(t, a_i, b_i) for t in ts[::-1]])


def band(out, inn, f, front, grow=0.0):
    rx, ry = CYAN_RX, CYAN_RY
    return ellipse_half(rx + out + grow, ry + out * f + grow, max(rx + inn - grow, 0.1), max(ry + inn * f - grow, 0.1), front)


def grown(poly, g):
    """Pieces that, unioned with poly, grow it by g: the clearance around the body."""
    out = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        nx, ny = -dy / L * g, dx / L * g
        out.append(cw([(a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny), (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny)]))
        out.append(circle(a[0], a[1], g, 24))
    return out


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
    """Ordered layers: (role, colour, ink polygons, hole polygons). Holes cut only their own layer.
    1. ring-back:  back half of every band, cut away inside the truck plus a gap, so it passes behind the cab.
    2. body:       the truck, knocked out where the front half crosses it, so the ring reads in front.
    3. ring-front: front half of every band, cut around each wheel.
    4. wheels:     drawn last and never cut, so both tires read whole at every size."""
    f, g, wg = FLARE[master], BODY_GAP[master], WHEEL_GAP[master]
    spec = BANDS[master]
    body = cw(BODY)
    wcut = [circle(cx, cy, WHEEL_R + wg) for cx, cy in WHEELS]
    silhouette = [body] + grown(body, g) + wcut
    layers = [("ring-back", col, [band(o, i, f, False)], silhouette) for col, o, i in spec]
    layers.append(("body", "ice", [body], [band(o, i, f, True, grow=g) for _, o, i in spec]))
    layers += [("ring-front", col, [band(o, i, f, True)], wcut) for col, o, i in spec]
    for cx, cy in WHEELS:
        ink, holes = wheel(cx, cy, master != "small")
        layers.append(("wheel", "ice", ink, holes))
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

# ---------- secondary logo: ROVER with the ring around the V (approved Dec 7 2026) ----------
# The primary ring, scaled by SEC_K so it clears the O and the E. Large keeps all four bands;
# small keeps the primary's single cyan band, as the primary does at small sizes.
SEC_K = 0.128
SEC_GAP = dict(large=0.45, small=0.55)  # clearance where the ring crosses the letters


def secondary(master):
    """(back bands, front bands) as [(tone, poly)], on the wordmark's own grid."""
    global RING_C, CYAN_RX, CYAN_RY, ellipse_half
    saved = RING_C, CYAN_RX, CYAN_RY, ellipse_half
    full = ellipse_half
    ellipse_half = lambda a, b, c, d_, front, n=48: full(a, b, c, d_, front, n)
    vx = 16 + KERN["RO"] + 16 + KERN["OV"]
    RING_C = (vx + 8.0, 5.0)
    CYAN_RX = 82.0 * SEC_K
    CYAN_RY = CYAN_RX * 0.17
    src = BANDS["large" if master == "large" else "small"]
    f = FLARE["large" if master == "large" else "small"]
    back = [(c, band(o * SEC_K, i * SEC_K, f, False)) for c, o, i in src]
    front = [(c, band(o * SEC_K, i * SEC_K, f, True)) for c, o, i in src]
    RING_C, CYAN_RX, CYAN_RY, ellipse_half = saved
    return back, front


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
    for master in ("large", "small"):
        back, front = secondary(master)
        pts = [pt for _, p in back + front for pt in p] + [pt for p in wpolys for pt in p]
        bx0, by0 = min(p[0] for p in pts) - 0.5, min(p[1] for p in pts) - 0.5
        bx1, by1 = max(p[0] for p in pts) + 0.5, max(p[1] for p in pts) + 0.5
        lay = lambda bands: ", ".join(f'{{ tone: "{c}", d: "{d(p)}" }}' for c, p in bands)
        ts.append(f"export const ROVER_RING_{master.upper()} = {{ box: [{bx0:.2f}, {by0:.2f}, {bx1 - bx0:.2f}, {by1 - by0:.2f}] as const, "
                  f"gap: {SEC_GAP[master]}, back: [{lay(back)}] as {{ tone: LogoLayer[\"tone\"]; d: string }}[], "
                  f"front: [{lay(front)}] as {{ tone: LogoLayer[\"tone\"]; d: string }}[] }};")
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

    # Secondary: ROVER with the ring around the V, on the dark tile, large and small masters.
    wd = " ".join(d(p) for p in wpolys)
    for master, name in (("large", "secondary"), ("small", "secondary-small")):
        back, front = secondary(master)
        g = SEC_GAP[master]
        m = 'maskUnits="userSpaceOnUse" x="-10" y="-10" width="120" height="40"'
        fd = " ".join(d(p) for _, p in front)
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -10 112 31"><defs>'
               f'<mask id="b" {m}><rect x="-10" y="-10" width="120" height="40" fill="#fff"/>'
               f'<path d="{wd}" fill="#000" stroke="#000" stroke-width="{2 * g}" stroke-linejoin="round"/></mask>'
               f'<mask id="w" {m}><rect x="-10" y="-10" width="120" height="40" fill="#fff"/>'
               f'<path d="{fd}" fill="#000" stroke="#000" stroke-width="{2 * g}" stroke-linejoin="round"/></mask></defs>'
               f'<rect x="-6" y="-10" width="112" height="31" rx="5" fill="{C["space"]}"/>'
               f'<g mask="url(#b)">{"".join(f"<path d=\"{d(p)}\" fill=\"{C[c]}\"/>" for c, p in back)}</g>'
               f'<path d="{wd}" fill="{C["ice"]}" mask="url(#w)"/>'
               f'{"".join(f"<path d=\"{d(p)}\" fill=\"{C[c]}\"/>" for c, p in front)}</svg>\n')
        write(f"design/{name}.svg", svg)

    s, tx, ty = fit("large", 132)
    defs, body = svg_mark("large", tx, ty, s, idp="k")
    write("design/mark.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" rx="32" fill="{C["space"]}"/>{body}</svg>\n')
    write("design/icon.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" fill="{C["space"]}"/>{body}</svg>\n')

    s, tx, ty = fit("small", 142)
    defs, body = svg_mark("small", tx, ty, s, idp="f")
    write("public/favicon.svg", f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 150"><defs>{defs}</defs>'
          f'<rect width="150" height="150" rx="30" fill="{C["space"]}"/>{body}</svg>\n')

    icons = os.path.join(ROOT, "public", "icons")
    os.makedirs(icons, exist_ok=True)
    s, tx, ty = fit("large", 132)
    rounded(render(512, "large", s, tx, ty)).save(os.path.join(icons, "icon-512.png"))
    rounded(render(192, "large", s, tx, ty)).save(os.path.join(icons, "icon-192.png"))
    s, tx, ty = fit("medium", 134)
    rounded(render(96, "medium", s, tx, ty)).save(os.path.join(icons, "icon-96.png"))
    s, tx, ty = fit("small", 142)
    rounded(render(48, "small", s, tx, ty)).save(os.path.join(icons, "icon-48.png"))
    # Apple touch icon: iOS rounds it itself, so it is full bleed.
    s, tx, ty = fit("large", 128)
    render(180, "large", s, tx, ty).save(os.path.join(icons, "apple-touch-180.png"))
    # Maskable: the whole ring stays inside the central 80% safe zone, so launcher masks don't clip its ends.
    x0, y0, x1, y1 = mark_bbox("large")
    s = 0.62
    tx, ty = 75 - s * (x0 + x1) / 2, 75 - s * (y0 + y1) / 2
    render(512, "large", s, tx, ty).save(os.path.join(icons, "icon-maskable-512.png"))
    # Monochrome for Android themed icons: white ink on transparent, same safe zone.
    render(512, "medium", s, tx, ty, bg=False, mono=True).save(os.path.join(icons, "icon-monochrome-512.png"))
    print("ok", round(ww, 2))


if __name__ == "__main__":
    main()
