"""Generate Kosh's ORIGINAL anime-inspired artwork (v29.22).

Every scene and figure here is drawn from scratch with simple shapes: no
characters, logos or artwork from any franchise. Universe names are generic.
To use licensed artwork instead, drop files with the same names into
frontend/public/anime/<universe>/ (scene.svg or scene.webp, figure.svg).

    python scripts/gen_anime_art.py
"""
import math
import random
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "frontend" / "public" / "anime"
W, H = 1600, 600


def ridge(seed, base, amp, step=20, freq=(0.004, 0.011, 0.023), sharp=False):
    rnd = random.Random(seed)
    ph = [rnd.uniform(0, 6.28) for _ in freq]
    am = [amp, amp * 0.45, amp * 0.18]
    pts = []
    for x in range(-20, W + 40, step):
        y = base
        for f, p, a in zip(freq, ph, am):
            v = math.sin(x * f + p)
            if sharp:
                v = 1 - 2 * abs(v)
            y -= a * v
        pts.append((x, round(y, 1)))
    d = f"M-20,{H} " + " ".join(f"L{x},{y}" for x, y in pts) + f" L{W + 40},{H} Z"
    return d


def grad(id_, stops, vertical=True):
    a = 'x1="0" y1="0" x2="0" y2="1"' if vertical else 'x1="0" y1="0" x2="1" y2="0"'
    s = "".join(f'<stop offset="{o}" stop-color="{c}"{f" stop-opacity={chr(34)}{op}{chr(34)}" if op is not None else ""}/>' for o, c, op in stops)
    return f'<linearGradient id="{id_}" {a}>{s}</linearGradient>'


def svg(defs, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">'
            f"<defs>{defs}</defs>{body}</svg>\n")


def layers(colors, seeds, bases, amps, sharp=False):
    return "".join(f'<path d="{ridge(s, b, a, sharp=sharp)}" fill="{c}"/>' for c, s, b, a in zip(colors, seeds, bases, amps))


def stars(seed, n, ymax, color="#fff"):
    rnd = random.Random(seed)
    return "".join(f'<circle cx="{rnd.randint(0, W)}" cy="{rnd.randint(0, ymax)}" r="{rnd.choice([0.8, 1, 1.3, 1.7])}" fill="{color}" opacity="{rnd.uniform(0.3, 0.9):.2f}"/>' for _ in range(n))


def clouds(seed, n, y0, y1, color="#fff", op=0.7):
    rnd = random.Random(seed)
    out = []
    for _ in range(n):
        cx, cy, s = rnd.randint(0, W), rnd.randint(y0, y1), rnd.uniform(0.6, 1.4)
        blobs = "".join(f'<ellipse cx="{cx + dx * s:.0f}" cy="{cy + dy * s:.0f}" rx="{rx * s:.0f}" ry="{ry * s:.0f}"/>' for dx, dy, rx, ry in [(0, 0, 70, 20), (-40, 6, 46, 16), (45, 4, 52, 17), (10, -12, 40, 18)])
        out.append(f'<g fill="{color}" opacity="{op}">{blobs}</g>')
    return "".join(out)


def roofs(seed, y, color):
    rnd = random.Random(seed)
    out, x = [], 80
    while x < W - 80:
        w = rnd.randint(50, 110)
        h = rnd.randint(18, 34)
        top = y - h
        out.append(f'<rect x="{x + 8}" y="{top + 8}" width="{w - 16}" height="{h + 30}" fill="{color}"/>'
                   f'<path d="M{x - 10},{top + 12} Q{x + w / 2},{top - 14} {x + w + 10},{top + 12} L{x + w - 6},{top + 18} L{x + 6},{top + 18} Z" fill="{color}"/>')
        x += w + rnd.randint(40, 160)
    return "".join(out)


def skyline(seed, base, color, windows=None, neon=None):
    rnd = random.Random(seed)
    out, x = [], -10
    while x < W:
        w, h = rnd.randint(36, 90), rnd.randint(60, 230)
        out.append(f'<rect x="{x}" y="{base - h}" width="{w}" height="{h + 200}" fill="{color}"/>')
        if neon and rnd.random() < 0.45:
            out.append(f'<rect x="{x}" y="{base - h}" width="{w}" height="2" fill="{rnd.choice(neon)}" opacity="0.9"/>')
        if windows:
            for _ in range(rnd.randint(2, 7)):
                out.append(f'<rect x="{x + rnd.randint(4, w - 10)}" y="{base - h + rnd.randint(8, h - 6)}" width="4" height="5" fill="{windows}" opacity="{rnd.uniform(0.4, 0.9):.2f}"/>')
        x += w + rnd.randint(2, 14)
    return "".join(out)


def scene_shinobi():
    d = grad("sk", [(0, "#2d2b5e", None), (0.45, "#a3546e", None), (0.75, "#f08a5d", None), (1, "#ffd08a", None)]) + \
        '<radialGradient id="sun"><stop offset="0" stop-color="#fff3c4"/><stop offset="1" stop-color="#ffb46b" stop-opacity="0"/></radialGradient>'
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + stars(1, 40, 140) + \
        '<circle cx="1180" cy="330" r="190" fill="url(#sun)" opacity="0.8"/><circle cx="1180" cy="330" r="62" fill="#ffe7b0"/>' + \
        clouds(2, 5, 150, 260, "#ffd3b0", 0.35) + \
        layers(["#6b5a8a", "#46607a"], [3, 4], [380, 420], [70, 55], sharp=True) + \
        f'<path d="{ridge(5, 470, 40)}" fill="#2c4a52"/>' + roofs(6, 470, "#22393f") + \
        layers(["#1b3331", "#10221f"], [7, 8], [520, 565], [30, 22])
    return svg(d, b)


def ship(x, y, s, c):
    return (f'<g transform="translate({x},{y}) scale({s})" fill="{c}">'
            '<path d="M-120,0 L120,0 L95,34 L-100,34 Z"/><rect x="-6" y="-170" width="7" height="172"/><rect x="62" y="-120" width="6" height="122"/>'
            '<path d="M4,-160 Q70,-110 4,-50 Z" opacity="0.92"/><path d="M-4,-150 Q-80,-100 -4,-40 Z" opacity="0.85"/><path d="M70,-112 Q115,-80 70,-40 Z" opacity="0.85"/>'
            '<path d="M-3,-175 L-3,-196 L30,-188 Z"/></g>')


def scene_voyage():
    d = grad("sk", [(0, "#163e7a", None), (0.55, "#4f97cf", None), (0.82, "#ffd59e", None), (1, "#ffb878", None)]) + \
        grad("sea", [(0, "#1d6a96", None), (1, "#0b3557", None)])
    waves = "".join(f'<path d="M{x},{y} q30,-8 60,0 t60,0" stroke="#bfe3f5" stroke-width="2" fill="none" opacity="0.35"/>' for x, y in
                    [(random.Random(i).randint(0, 1540), random.Random(i * 7).randint(440, 590)) for i in range(26)])
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + clouds(11, 7, 70, 300, "#ffffff", 0.75) + \
        '<circle cx="380" cy="390" r="54" fill="#fff1c9" opacity="0.95"/>' + \
        f'<path d="{ridge(12, 400, 26)}" fill="#3d6f8d" opacity="0.6"/>' + \
        '<rect y="405" width="1600" height="195" fill="url(#sea)"/>' + \
        '<path d="M340,410 L420,410 L410,600 L350,600 Z" fill="#fff1c9" opacity="0.18"/>' + waves + ship(1080, 430, 0.95, "#10263a")
    return svg(d, b)


def scene_cursed():
    d = grad("sk", [(0, "#07061a", None), (0.5, "#24124d", None), (1, "#4a2172", None)]) + \
        '<filter id="gl"><feGaussianBlur stdDeviation="6"/></filter>'
    arcs = "".join(f'<path d="M{a},{b} C{a + 150},{b - 160} {a + 320},{b + 120} {a + 470},{b - 40}" stroke="{c}" stroke-width="{w}" fill="none" opacity="0.55" filter="url(#gl)"/>'
                   for a, b, c, w in [(180, 300, "#4cc9f0", 10), (520, 220, "#9d4edd", 14), (900, 330, "#4361ee", 9), (1100, 180, "#c77dff", 8)])
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + stars(21, 70, 300) + \
        '<path d="M1290,110 a70,70 0 1,0 50,120 a56,56 0 1,1 -50,-120 Z" fill="#e8ddff" opacity="0.9"/>' + arcs + \
        skyline(22, 470, "#140c2e", windows="#c9b6ff") + skyline(23, 540, "#0a0719", windows="#8fd3ff")
    return svg(d, b)


def scene_blade():
    d = grad("sk", [(0, "#070d26", None), (0.6, "#1b2a5c", None), (1, "#2c3d73", None)]) + \
        '<radialGradient id="halo"><stop offset="0" stop-color="#fdf3d2" stop-opacity="0.65"/><stop offset="1" stop-color="#fdf3d2" stop-opacity="0"/></radialGradient>' + \
        grad("wt", [(0, "#1d2c5a", None), (1, "#0a1230", None)])
    rnd = random.Random(31)
    wis = []
    for i in range(26):
        x = 20 + i * 62 + rnd.randint(-18, 18)
        ln = rnd.randint(70, 190)
        for k in range(9):
            yy = k * ln / 9
            r = 13 - k * 1.1
            wis.append(f'<circle cx="{x + rnd.randint(-6, 6)}" cy="{yy:.0f}" r="{max(r, 3):.1f}" fill="{rnd.choice(["#b48ee0", "#9b72cf", "#d4b5f2", "#8a63c4"])}" opacity="{0.6 + rnd.random() * 0.35:.2f}"/>')
    pines = "".join(f'<path d="M{x},{y} l-{w},{h} h{2 * w} Z" fill="#0b1531"/>' for x, y, w, h in
                    [(rnd.randint(0, 1600), rnd.randint(340, 400), rnd.randint(26, 48), rnd.randint(110, 180)) for _ in range(40)])
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + stars(32, 80, 330) + \
        '<circle cx="980" cy="230" r="240" fill="url(#halo)"/><circle cx="980" cy="230" r="96" fill="#fbf1cf"/>' + \
        f'<path d="{ridge(33, 430, 40)}" fill="#16224a"/>' + pines + \
        '<rect y="480" width="1600" height="120" fill="url(#wt)"/>' + \
        '<path d="M930,486 L1030,486 L1010,600 L950,600 Z" fill="#fbf1cf" opacity="0.18"/>' + \
        "".join(f'<path d="M{x},{y} q40,-12 80,0" stroke="#7fa2e0" stroke-width="2" fill="none" opacity="0.4"/>' for x, y in [(random.Random(i).randint(0, 1520), random.Random(i + 99).randint(500, 590)) for i in range(18)]) + \
        "".join(wis)
    return svg(d, b)


def scene_sky():
    d = grad("sk", [(0, "#3a7bd5", None), (0.5, "#79b6f2", None), (0.85, "#ffd27a", None), (1, "#ff9e4a", None)]) + \
        '<radialGradient id="aura"><stop offset="0" stop-color="#fff3a8"/><stop offset="0.4" stop-color="#ffc83d" stop-opacity="0.55"/><stop offset="1" stop-color="#ff9e4a" stop-opacity="0"/></radialGradient>'
    rays = "".join(f'<path d="M1180,300 L{1180 + 900 * math.cos(a):.0f},{300 + 900 * math.sin(a):.0f} L{1180 + 900 * math.cos(a + 0.05):.0f},{300 + 900 * math.sin(a + 0.05):.0f} Z" fill="#fff1b8" opacity="0.13"/>' for a in [i * 0.39 for i in range(16)])
    mesas = "".join(f'<path d="M{x},{600} L{x + 20},{y} L{x + w - 20},{y} L{x + w},600 Z" fill="{c}"/>' for x, y, w, c in
                    [(60, 380, 260, "#b0643a"), (420, 420, 200, "#9a5432"), (760, 360, 300, "#c0743f"), (1260, 400, 240, "#a85b35")])
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + rays + '<circle cx="1180" cy="300" r="230" fill="url(#aura)"/>' + \
        clouds(41, 8, 80, 330, "#ffffff", 0.8) + mesas + f'<path d="{ridge(42, 540, 24)}" fill="#6f3a22"/>'
    return svg(d, b)


def scene_shadow():
    d = grad("sk", [(0, "#03050f", None), (0.6, "#0b1636", None), (1, "#10244a", None)]) + \
        '<radialGradient id="pg"><stop offset="0" stop-color="#8be9ff" stop-opacity="0.9"/><stop offset="0.35" stop-color="#3a86ff" stop-opacity="0.55"/><stop offset="1" stop-color="#3a86ff" stop-opacity="0"/></radialGradient>'
    rnd = random.Random(51)
    spires = "".join(f'<path d="M{x},600 L{x + w / 2},{y} L{x + w},600 Z" fill="{c}"/>' for x, y, w, c in
                     [(rnd.randint(-40, 1600), rnd.randint(160, 380), rnd.randint(60, 140), rnd.choice(["#08112a", "#0b1733", "#060c1f"])) for _ in range(22)])
    motes = "".join(f'<circle cx="{rnd.randint(600, 1000)}" cy="{rnd.randint(150, 520)}" r="{rnd.uniform(1, 3):.1f}" fill="#8be9ff" opacity="{rnd.uniform(0.3, 0.9):.2f}"/>' for _ in range(40))
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + stars(52, 50, 300, "#9fc3ff") + \
        '<ellipse cx="800" cy="330" rx="330" ry="330" fill="url(#pg)"/>' + \
        '<ellipse cx="800" cy="330" rx="120" ry="190" fill="none" stroke="#8be9ff" stroke-width="6" opacity="0.85"/><ellipse cx="800" cy="330" rx="104" ry="172" fill="#0a1d4a" opacity="0.8"/>' + \
        motes + spires + f'<path d="{ridge(53, 560, 20)}" fill="#040817"/>'
    return svg(d, b)


def scene_neon():
    d = grad("sk", [(0, "#0a0518", None), (0.55, "#2a0f4d", None), (1, "#5a1a6e", None)]) + \
        grad("sun", [(0, "#ffd36e", None), (1, "#ff3f8e", None)])
    sun = '<circle cx="800" cy="330" r="150" fill="url(#sun)"/>' + "".join(f'<rect x="640" y="{330 + k * 22}" width="320" height="{4 + k * 2}" fill="#2a0f4d"/>' for k in range(1, 7))
    grid = "".join(f'<path d="M800,450 L{800 + (i - 10) * 160},600" stroke="#ff3fd1" stroke-width="1.4" opacity="0.6"/>' for i in range(21)) + \
        "".join(f'<path d="M0,{450 + k * k * 4} H1600" stroke="#ff3fd1" stroke-width="1.2" opacity="0.5"/>' for k in range(1, 8))
    b = '<rect width="1600" height="600" fill="url(#sk)"/>' + stars(61, 60, 260) + sun + \
        skyline(62, 450, "#12062a", windows="#5ff2ff", neon=["#5ff2ff", "#ff3fd1", "#ffd36e"]) + '<rect y="450" width="1600" height="150" fill="#0c0420"/>' + grid
    return svg(d, b)


# ---------------------------------------------------------------- figures
FIG_W, FIG_H = 400, 600


def figure(accent, extra="", cape="#0b1020"):
    body = (
        f'<g fill="{cape}" stroke="{accent}" stroke-width="2.2" stroke-linejoin="round">'
        '<path d="M150,240 Q120,360 96,470 Q150,500 168,470 L176,400 L196,470 L230,470 L224,380 Q246,320 236,240 Q196,214 150,240 Z"/>'  # coat
        '<path d="M176,470 L170,560 L190,562 L198,470 Z"/><path d="M206,470 L214,560 L234,560 L228,470 Z"/>'  # legs
        '<path d="M236,250 Q268,300 262,360 L248,362 Q246,312 224,282 Z"/>'  # right arm
        '<path d="M152,248 Q126,296 132,350 L146,352 Q146,304 168,276 Z"/>'  # left arm
        '<circle cx="194" cy="200" r="34"/>'  # head
        '</g>'
    )
    ground = f'<ellipse cx="200" cy="566" rx="120" ry="12" fill="{accent}" opacity="0.18"/>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {FIG_W} {FIG_H}">{ground}{extra}{body}</svg>\n')


FIGS = {
    "shinobi": figure("#ffb46b", '<path d="M170,186 Q120,170 70,196 Q120,186 168,196 Z" fill="#ffb46b"/><path d="M160,250 Q100,300 60,280 Q110,276 150,236 Z" fill="#ff7a59" opacity="0.8"/>'),
    "voyage": figure("#ffd59e", '<path d="M262,356 L330,300" stroke="#ffd59e" stroke-width="7" stroke-linecap="round"/><path d="M110,250 Q60,360 70,470 Q100,400 140,260 Z" fill="#9b2c2c" opacity="0.85"/>'),
    "cursed": figure("#9d7bff", '<circle cx="290" cy="250" r="46" fill="#4cc9f0" opacity="0.35"/><circle cx="290" cy="250" r="22" fill="#c77dff" opacity="0.6"/>'),
    "blade": figure("#d4b5f2", '<path d="M150,250 L310,90" stroke="#e8ecff" stroke-width="5" stroke-linecap="round"/><path d="M164,236 L180,252" stroke="#d4b5f2" stroke-width="9"/>'),
    "sky": figure("#ffd23d", '<ellipse cx="196" cy="330" rx="150" ry="250" fill="#ffd23d" opacity="0.22"/><circle cx="196" cy="158" r="13" fill="#0b1020" stroke="#ffd23d" stroke-width="2"/>'),
    "shadow": figure("#8be9ff", '<path d="M150,200 Q194,120 238,200 Q194,176 150,200 Z" fill="#0b1020" stroke="#8be9ff" stroke-width="2"/><path d="M262,356 L300,420" stroke="#8be9ff" stroke-width="5"/><path d="M132,350 L100,414" stroke="#8be9ff" stroke-width="5"/>'),
    "neon": figure("#5ff2ff", '<rect x="168" y="190" width="56" height="12" rx="6" fill="#ff3fd1"/>'),
}

SCENES = {"shinobi": scene_shinobi, "voyage": scene_voyage, "cursed": scene_cursed, "blade": scene_blade,
          "sky": scene_sky, "shadow": scene_shadow, "neon": scene_neon}


def main():
    for name, fn in SCENES.items():
        d = OUT / name
        d.mkdir(parents=True, exist_ok=True)
        (d / "scene.svg").write_text(fn())
        (d / "figure.svg").write_text(FIGS[name])
        print(name, (d / "scene.svg").stat().st_size)


if __name__ == "__main__":
    main()
