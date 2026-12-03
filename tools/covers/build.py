#!/usr/bin/env python3
"""
Work-cover generator — "spec sheet" plates that match the site
(dark ground, cream line-work, one orange accent, Gambarino / Satoshi /
Space Mono). Each plate is plain HTML + inline SVG, rendered to JPG by
render.sh with headless Chrome at two sizes:

  images/work/<id>.jpg       1080 x 1320  (9:11 — work cards)
  images/work/<id>-wide.jpg  1600 x 1000  (16:10 — case-study hero)

Run:  python3 tools/covers/build.py && sh tools/covers/render.sh
"""
import math, random, os

HERE = os.path.dirname(os.path.abspath(__file__))

INK = "#eae6dd"
DIM = "#8f8c83"
ACC = "#ff4d00"
PANEL = "#161612"
PANEL2 = "#1d1d18"
BG = "#0c0c0a"

def f(n):  # compact number
    return f"{n:.1f}".rstrip("0").rstrip(".")

# ------------------------------------------------------------------ shared
DEFS = f"""
<defs>
  <pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="9" height="9" fill="{PANEL2}"/>
    <line x1="0" y1="0" x2="0" y2="9" stroke="rgba(234,230,221,.16)" stroke-width="1.6"/>
  </pattern>
  <pattern id="hatchAcc" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
    <rect width="9" height="9" fill="#2a1408"/>
    <line x1="0" y1="0" x2="0" y2="9" stroke="rgba(255,77,0,.7)" stroke-width="1.8"/>
  </pattern>
  <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
    <path d="M0 0 L10 5 L0 10 z" fill="{ACC}"/>
  </marker>
</defs>"""

SVG_CSS = f"""
.s   {{ fill:none; stroke:{INK}; stroke-width:2; }}
.sd  {{ fill:none; stroke:rgba(234,230,221,.32); stroke-width:1.5; }}
.sh  {{ fill:none; stroke:rgba(234,230,221,.10); stroke-width:1; }}
.sa  {{ fill:none; stroke:{ACC}; stroke-width:3; stroke-linecap:round; }}
.halo {{ paint-order:stroke; stroke:{PANEL}; stroke-width:7px; stroke-linejoin:round; }}
.tm  {{ font-family:"Space Mono",monospace; font-size:13px; letter-spacing:.12em; fill:{DIM}; }}
.tg  {{ font-family:"Gambarino",serif; fill:{INK}; letter-spacing:-.01em; }}
.ts  {{ font-family:"Satoshi",sans-serif; fill:{INK}; }}
"""

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title}</title>
<link href="https://api.fontshare.com/v2/css?f[]=gambarino@400&display=block" rel="stylesheet">
<link href="https://api.fontshare.com/v2/css?f[]=satoshi@400,500&display=block" rel="stylesheet">
<link href="https://fonts.googleapis.com/css2?family=Space+Mono:wght@400;700&display=block" rel="stylesheet">
<style>
:root {{ --ink:{ink}; --dim:{dim}; --acc:{acc}; }}
* {{ margin:0; padding:0; box-sizing:border-box; }}
html, body {{ width:100%; height:100%; overflow:hidden; background:#0f0f0c; }}
.plate {{ position:relative; width:100vw; height:100vh;
  background: radial-gradient(110% 75% at 50% 42%, #171712 0%, #0f0f0c 72%); color:var(--ink); }}
.dots {{ position:absolute; inset:0;
  background-image: radial-gradient(rgba(234,230,221,.075) 1px, transparent 1.3px);
  background-size: 2.6vmin 2.6vmin; background-position: center; }}
.mark {{ position:absolute; width:3.2vmin; height:3.2vmin; border-color:rgba(234,230,221,.42); border-style:solid; border-width:0; }}
.mark.tl {{ top:2.4vmin; left:2.4vmin; border-top-width:1px; border-left-width:1px; }}
.mark.tr {{ top:2.4vmin; right:2.4vmin; border-top-width:1px; border-right-width:1px; }}
.mark.bl {{ bottom:2.4vmin; left:2.4vmin; border-bottom-width:1px; border-left-width:1px; }}
.mark.br {{ bottom:2.4vmin; right:2.4vmin; border-bottom-width:1px; border-right-width:1px; }}
.bar {{ position:absolute; left:6vmin; right:6vmin; display:flex; justify-content:space-between; gap:3vmin;
  font: 400 1.75vmin/1.2 "Space Mono", monospace; letter-spacing:.14em; white-space:nowrap; text-transform:uppercase; color:var(--dim); }}
.bar--t {{ top:5.6vmin; padding-bottom:2vmin; border-bottom:1px solid rgba(234,230,221,.14); }}
.bar--b {{ bottom:5.6vmin; padding-top:2vmin; border-top:1px solid rgba(234,230,221,.14); }}
.bar b {{ font-weight:400; color:var(--ink); }}
.bar .a {{ color:var(--acc); }}
.art {{ position:absolute; left:6vmin; right:6vmin; top:12.5vmin; bottom:12.5vmin; display:grid; place-items:center; }}
.art svg {{ position:absolute; inset:0; width:100%; height:100%; overflow:visible; }}
.side {{ display:none; }}
@media (min-aspect-ratio: 5/4) {{
  .art {{ left:34vw; right:6vmin; }}
  .side {{ display:flex; flex-direction:column; position:absolute; top:16vmin; bottom:16vmin; width:22vw; }}
  .side--l {{ left:6vmin; justify-content:space-between; }}
  .side--r {{ display:none; }} /* facts already sit under the hero in the case study */
  .kicker {{ font: 400 1.7vmin/1.4 "Space Mono", monospace; letter-spacing:.14em; text-transform:uppercase; color:var(--acc); }}
  .cap {{ font: 400 3.4vmin/1.22 "Gambarino", serif; letter-spacing:-.01em; color:var(--ink); margin-top:2.2vmin; }}
  .note {{ font: 400 1.9vmin/1.55 "Satoshi", sans-serif; color:var(--dim); max-width:30ch; }}
  .fact {{ border-top:1px solid rgba(234,230,221,.14); padding-top:1.6vmin; }}
  .fact b {{ display:block; font: 400 5vmin/1 "Gambarino", serif; letter-spacing:-.02em; color:var(--ink); }}
  .fact b.a {{ color:var(--acc); }}
  .fact span {{ display:block; margin-top:1vmin; font: 400 1.6vmin/1.3 "Space Mono", monospace; letter-spacing:.14em; text-transform:uppercase; color:var(--dim); }}
}}
{svgcss}
</style></head>
<body><div class="plate">
  <div class="dots"></div>
  <i class="mark tl"></i><i class="mark tr"></i><i class="mark bl"></i><i class="mark br"></i>
  <div class="bar bar--t"><span>{tl}</span><span>{tr}</span></div>
  <aside class="side side--l"><div><div class="kicker">{kicker}</div><p class="cap">{caption}</p></div><p class="note">{note}</p></aside>
  <aside class="side side--r">{facts}</aside>
  <div class="art"><svg viewBox="{vb}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">{defs}{svg}</svg></div>
  <div class="bar bar--b"><span>{bl}</span><span>{br}</span></div>
</div></body></html>"""

def page(**kw):
    facts = "".join(f'<div class="fact"><b class="{c}">{v}</b><span>{l}</span></div>' for v, l, c in kw.pop("facts"))
    kw.setdefault("vb", "0 0 1000 1000")
    return PAGE.format(ink=INK, dim=DIM, acc=ACC, svgcss=SVG_CSS, defs=DEFS, facts=facts, **kw)

def T(x, y, s, cls="tm", size=None, anchor="start", fill=None, extra=""):
    st = []
    if size: st.append(f"font-size:{size}px")
    if fill: st.append(f"fill:{fill}")
    style = f' style="{";".join(st)}"' if st else ""
    a = f' text-anchor="{anchor}"' if anchor != "start" else ""
    return f'<text x="{f(x)}" y="{f(y)}" class="{cls}"{a}{style}{extra}>{s}</text>'

def pill(x, y, w, h, label, filled=False, size=11):
    fill = ACC if filled else "none"
    stroke = "" if filled else ' stroke="rgba(234,230,221,.32)" stroke-width="1.3"'
    tf = BG if filled else DIM
    return (f'<rect x="{f(x)}" y="{f(y)}" width="{f(w)}" height="{f(h)}" rx="{f(h/2)}" fill="{fill}"{stroke}/>'
            + T(x + w / 2, y + h / 2 + size * 0.36, label, size=size, anchor="middle", fill=tf))

def marker(x, y, letter):
    return (f'<circle cx="{f(x)}" cy="{f(y)}" r="13" fill="{ACC}"/>'
            + T(x, y + 4.5, letter, size=13, anchor="middle", fill=BG, extra=' font-weight="700"'))

def path_from(pts, close=False):
    d = "M" + " L".join(f"{f(x)} {f(y)}" for x, y in pts)
    return d + (" Z" if close else "")

def catmull(pts, closed=True):
    """Smooth path through points (Catmull-Rom -> cubic Bézier)."""
    n = len(pts)
    d = f"M{f(pts[0][0])} {f(pts[0][1])}"
    rng = range(n) if closed else range(n - 1)
    for i in rng:
        p0 = pts[(i - 1) % n] if closed or i > 0 else pts[0]
        p1 = pts[i]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n] if closed or i + 2 < n else pts[-1]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f" C{f(c1[0])} {f(c1[1])} {f(c2[0])} {f(c2[1])} {f(p2[0])} {f(p2[1])}"
    return d + (" Z" if closed else "")

def bez(p0, p1, p2, t):
    return ((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
            (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1])

# ------------------------------------------------------------------ 01 Blends website
def blends_web():
    s = []
    # browser window
    s.append(f'<rect x="60" y="110" width="880" height="720" rx="16" fill="{PANEL}" class="s"/>')
    s.append('<line x1="60" y1="160" x2="940" y2="160" class="sd"/>')
    for i in range(3):
        s.append(f'<circle cx="{95 + i * 22}" cy="135" r="6" fill="rgba(234,230,221,.28)"/>')
    s.append('<rect x="390" y="121" width="220" height="28" rx="14" class="sd"/>')
    s.append(T(500, 140, "blends.in", size=12, anchor="middle"))
    # nav
    s.append(T(100, 212, "Blends", cls="tg", size=30))
    for x, l in ((420, "EVENTS"), (520, "CLUBS"), (612, "PASSES")):
        s.append(T(x, 208, l, size=12))
    s.append(f'<rect x="772" y="186" width="132" height="36" rx="18" fill="{ACC}"/>')
    s.append(T(838, 209, "Get started", cls="ts", size=15, anchor="middle", fill=BG, extra=' font-weight="500"'))
    s.append('<line x1="60" y1="244" x2="940" y2="244" class="sh"/>')
    # hero copy
    s.append(T(100, 330, "Seamless access to", cls="tg", size=56))
    s.append(f'<text x="100" y="394" class="tg" style="font-size:56px"><tspan fill="{ACC}">exceptional</tspan> events.</text>')
    for i, w in enumerate((380, 340, 220)):
        s.append(f'<rect x="100" y="{426 + i * 20}" width="{w}" height="8" rx="4" fill="rgba(234,230,221,.16)"/>')
    s.append(f'<rect x="100" y="506" width="160" height="46" rx="23" fill="{INK}"/>')
    s.append(T(180, 535, "Explore events", cls="ts", size=16, anchor="middle", fill=BG, extra=' font-weight="500"'))
    s.append(T(284, 535, "How it works →", cls="ts", size=16, fill=DIM))
    # stats
    s.append('<line x1="100" y1="604" x2="510" y2="604" class="sh"/>')
    for x, n, l in ((100, "20+", "COLLEGES"), (240, "50+", "PARTNERS"), (380, "10k+", "STUDENTS")):
        s.append(T(x, 660, n, cls="tg", size=46))
        s.append(T(x, 688, l, size=11))
    # filters
    x = 100
    for i, (l, w) in enumerate((("ALL", 58), ("MUSIC", 80), ("TECH", 70), ("CULTURE", 96))):
        s.append(pill(x, 752, w, 32, l, filled=(i == 0)))
        x += w + 10
    # event cards
    for (cx, cy, img, date, title, meta) in ((560, 290, "hatch", "MAR 15", "Neon Nights", "DELHI UNIV."),
                                             (748, 272, "hatchAcc", "MAR 22", "HackBlitz", "IIT BOMBAY")):
        s.append(f'<rect x="{cx}" y="{cy}" width="168" height="244" rx="12" fill="{PANEL2}" class="sd"/>')
        s.append(f'<rect x="{cx + 10}" y="{cy + 10}" width="148" height="140" rx="8" fill="url(#{img})"/>')
        s.append(f'<rect x="{cx + 18}" y="{cy + 18}" width="66" height="24" rx="12" fill="{BG}"/>')
        s.append(T(cx + 51, cy + 34, date, size=10, anchor="middle", fill=INK))
        s.append(T(cx + 14, cy + 184, title, cls="tg", size=22))
        s.append(T(cx + 14, cy + 210, meta, size=10))
        s.append(f'<circle cx="{cx + 146}" cy="{cy + 222}" r="9" class="sd"/>')
    # communities panel
    s.append(f'<rect x="560" y="566" width="356" height="222" rx="12" fill="{PANEL2}" class="sd"/>')
    s.append(T(582, 598, "CLUBS NEAR YOU", size=11))
    for i, (name, n) in enumerate((("Photography Club", "1.2K"), ("Coding Society", "860"), ("Dance Collective", "540"))):
        y = 636 + i * 52
        s.append(f'<circle cx="600" cy="{y}" r="17" fill="url(#hatch)" stroke="rgba(234,230,221,.3)"/>')
        s.append(T(630, y - 2, name, cls="ts", size=16))
        s.append(T(630, y + 16, f"{n} MEMBERS", size=10))
        s.append(T(892, y + 4, "+ JOIN" if i else "JOINED", size=10, anchor="end", fill=ACC if i == 0 else DIM))
        if i < 2:
            s.append(f'<line x1="582" y1="{y + 26}" x2="894" y2="{y + 26}" class="sh"/>')
    # annotation markers
    s.append(marker(80, 318, "A"))
    s.append(marker(560, 290, "B"))
    s.append(marker(560, 566, "C"))
    s.append(marker(80, 768, "D"))
    # legend under the window
    for i, l in enumerate(("VALUE PROPOSITION", "EVENT CARDS", "COMMUNITIES", "FILTERS")):
        x = 60 + i * 225
        s.append(T(x, 892, "ABCD"[i], size=12, fill=ACC))
        s.append(T(x + 22, 892, l, size=11))
    return page(title="Blends — Website", svg="".join(s),
                tl="001 / <b>Blends</b> — Website", tr="Campus event ecosystem",
                bl="Fig. 01 — Landing, desktop", br="D.K. — Selected work", vb="40 90 920 830",
                kicker="Fig. 01 — Landing page",
                caption="One scroll from the promise to a booked seat.",
                note="Value proposition, live event cards and campus communities share a single page, so discovery never leaves the fold.",
                facts=[("20+", "Colleges", ""), ("50+", "Partners", ""), ("10k+", "Students", "a")])

# ------------------------------------------------------------------ 02 Traffic AI
def traffic():
    rnd = random.Random(7)
    s = []
    X0, Y0, X1, Y1 = 40, 50, 960, 700
    s.append(f'<clipPath id="map"><rect x="{X0}" y="{Y0}" width="{X1 - X0}" height="{Y1 - Y0}" rx="14"/></clipPath>')
    s.append(f'<rect x="{X0}" y="{Y0}" width="{X1 - X0}" height="{Y1 - Y0}" rx="14" fill="{PANEL}" class="sd"/>')
    g = ['<g clip-path="url(#map)">']
    # minor street grid (rotated)
    g.append('<g transform="rotate(-14 500 375)">')
    for i in range(-14, 36):
        v = i * 34
        g.append(f'<line x1="-200" y1="{v}" x2="1200" y2="{v}" stroke="rgba(234,230,221,.055)"/>')
        g.append(f'<line x1="{v}" y1="-300" x2="{v}" y2="1100" stroke="rgba(234,230,221,.055)"/>')
    g.append('</g>')
    # lakes
    for (lx, ly, r) in ((265, 520, 52), (760, 205, 40), (690, 560, 30)):
        pts = []
        for k in range(10):
            a = k / 10 * 2 * math.pi
            rr = r * (0.75 + rnd.random() * 0.45)
            pts.append((lx + math.cos(a) * rr * 1.35, ly + math.sin(a) * rr))
        g.append(f'<path d="{catmull(pts)}" fill="rgba(234,230,221,.06)" stroke="rgba(234,230,221,.16)" stroke-width="1"/>')
    C = (505, 378)
    # rings
    def ring(rx, ry, noise, step=15):
        pts = []
        for a in range(0, 360, step):
            t = math.radians(a)
            k = 1 + (rnd.random() - .5) * noise
            pts.append((C[0] + math.cos(t) * rx * k, C[1] + math.sin(t) * ry * k))
        return pts
    outer = ring(330, 245, .12)
    inner = ring(150, 112, .10, 30)
    g.append(f'<path d="{catmull(outer)}" class="s" stroke-width="2.2"/>')
    g.append(f'<path d="{catmull(inner)}" class="s" stroke-width="1.6" stroke-opacity=".8"/>')
    # arterials (sampled quadratic curves)
    arts = []
    for a in (8, 47, 88, 128, 163, 203, 238, 283, 322):
        t = math.radians(a)
        end = (C[0] + math.cos(t) * 720, C[1] + math.sin(t) * 560)
        mid = ((C[0] + end[0]) / 2, (C[1] + end[1]) / 2)
        off = (rnd.random() - .5) * 120
        ctrl = (mid[0] - math.sin(t) * off, mid[1] + math.cos(t) * off)
        pts = [bez(C, ctrl, end, i / 80) for i in range(81)]
        arts.append(pts)
        g.append(f'<path d="{path_from(pts)}" class="s" stroke-width="1.8" stroke-opacity=".9"/>')
    # secondary connectors
    for _ in range(14):
        a, b = rnd.sample(range(len(arts)), 2)
        i, j = rnd.randint(18, 60), rnd.randint(18, 60)
        p, q = arts[a][i], arts[b][j]
        if math.dist(p, q) < 260:
            g.append(f'<path d="M{f(p[0])} {f(p[1])} L{f(q[0])} {f(q[1])}" class="sd" stroke-width="1"/>')
    # traffic dots
    for pts in arts:
        for i in range(6, 70, 3):
            if rnd.random() < .55:
                x, y = pts[i]
                g.append(f'<circle cx="{f(x + rnd.uniform(-3, 3))}" cy="{f(y + rnd.uniform(-3, 3))}" r="1.8" fill="rgba(234,230,221,.45)"/>')
    # congestion segments
    for k, (a, b) in ((1, (12, 34)), (4, (20, 40)), (6, (8, 26)), (8, (30, 50))):
        seg = arts[k][a:b]
        g.append(f'<path d="{path_from(seg)}" fill="none" stroke="{ACC}" stroke-width="6" stroke-linecap="round" stroke-opacity=".9"/>')
        for i in range(a, b, 2):
            x, y = arts[k][i]
            g.append(f'<circle cx="{f(x + rnd.uniform(-5, 5))}" cy="{f(y + rnd.uniform(-5, 5))}" r="2.2" fill="{ACC}"/>')
    # emergency corridor (dashed, arrowed)
    cor = arts[2][62:6:-1]
    g.append(f'<path d="{path_from(cor)}" fill="none" stroke="{ACC}" stroke-width="3" stroke-dasharray="10 8" marker-end="url(#arrow)"/>')
    sx, sy = arts[2][62]
    for r, o in ((10, 1), (22, .5), (36, .25)):
        g.append(f'<circle cx="{f(sx)}" cy="{f(sy)}" r="{r}" fill="{ACC if r == 10 else "none"}" stroke="{ACC}" stroke-opacity="{o}" stroke-width="1.6"/>')
    g.append('</g>')
    s += g
    # nodes + labels
    def nearest(pts, ring_pts):
        best = None
        for p in pts[4:]:
            for q in ring_pts:
                d = math.dist(p, q)
                if best is None or d < best[0]:
                    best = (d, p)
        return best[1]
    labels = {7: ("HEBBAL", "end"), 3: ("SILK BOARD", "start"), 0: ("WHITEFIELD", "end"), 5: ("YESHWANTPUR", "start")}
    for k, pts in enumerate(arts):
        p = nearest(pts, outer)
        s.append(f'<circle cx="{f(p[0])}" cy="{f(p[1])}" r="5.5" fill="{PANEL}" stroke="{INK}" stroke-width="2"/>')
        if k in labels:
            name, anc = labels[k]
            dx = -12 if anc == "end" else 12
            s.append(T(p[0] + dx, p[1] - 12, name, cls="tm halo", size=12, anchor=anc, fill=INK))
    s.append(f'<circle cx="{C[0]}" cy="{C[1]}" r="7" fill="{INK}"/>')
    s.append(T(C[0] + 14, C[1] - 14, "MG ROAD", cls="tm halo", size=12, fill=INK))
    # map chrome
    s.append(f'<rect x="60" y="70" width="230" height="104" rx="8" fill="{BG}" fill-opacity=".85" class="sh"/>')
    s.append(f'<line x1="78" y1="98" x2="112" y2="98" stroke="{ACC}" stroke-width="6" stroke-linecap="round"/>')
    s.append(T(124, 102, "CONGESTION", size=11))
    s.append(f'<line x1="78" y1="124" x2="112" y2="124" stroke="{ACC}" stroke-width="3" stroke-dasharray="8 6"/>')
    s.append(T(124, 128, "EMERGENCY CORRIDOR", size=11))
    s.append(f'<line x1="78" y1="150" x2="112" y2="150" stroke="{INK}" stroke-width="2"/>')
    s.append(T(124, 154, "ARTERIAL", size=11))
    s.append(f'<circle cx="806" cy="88" r="5" fill="{ACC}"/>')
    s.append(T(940, 92, "LIVE · BENGALURU", size=11, anchor="end", fill=INK))
    # forecast chart
    s.append(T(40, 760, "CONGESTION INDEX · 24H", size=11))
    cx0, cx1, cy0, cy1 = 40, 640, 780, 940
    for i in range(4):
        y = cy0 + i * (cy1 - cy0) / 3
        s.append(f'<line x1="{cx0}" y1="{f(y)}" x2="{cx1}" y2="{f(y)}" stroke="rgba(234,230,221,.12)" stroke-dasharray="2 6"/>')
    vals = [.35, .32, .30, .34, .42, .58, .74, .82, .78, .70, .66, .69, .72, .80, .86, .83]
    fc = [.83, .74, .66, .60, .57]
    n = len(vals) + len(fc) - 1
    def pt(i, v):
        return (cx0 + i / n * (cx1 - cx0), cy1 - v * (cy1 - cy0))
    hist = [pt(i, v) for i, v in enumerate(vals)]
    fut = [pt(len(vals) - 1 + i, v) for i, v in enumerate(fc)]
    area = hist + [(hist[-1][0], cy1), (hist[0][0], cy1)]
    s.append(f'<path d="{path_from(area, True)}" fill="rgba(234,230,221,.06)"/>')
    s.append(f'<path d="{catmull(hist, False)}" class="s"/>')
    s.append(f'<path d="{catmull(fut, False)}" fill="none" stroke="{ACC}" stroke-width="3" stroke-dasharray="9 7"/>')
    nx = hist[-1][0]
    s.append(f'<line x1="{f(nx)}" y1="{cy0 - 6}" x2="{f(nx)}" y2="{cy1}" class="sd"/>')
    s.append(T(nx + 8, cy0 + 8, "NOW", size=10, fill=INK))
    s.append(f'<circle cx="{f(fut[-1][0])}" cy="{f(fut[-1][1])}" r="6" fill="{ACC}"/>')
    # headline metric
    s.append(T(960, 772, "AVG WAIT · NEXT 30 MIN", size=11, anchor="end"))
    s.append(T(960, 880, "−24%", cls="tg", size=104, anchor="end", fill=ACC))
    s.append(T(960, 930, "3.2M VEHICLES TRACKED", size=11, anchor="end", fill=INK))
    return page(title="Traffic AI", svg="".join(s),
                tl="002 / <b>Traffic AI</b>", tr="Neural traffic command",
                bl="Fig. 02 — Live network", br="D.K. — Selected work", vb="20 30 960 930",
                kicker="Fig. 02 — Command map",
                caption="Read the whole city at a glance, then act on one junction.",
                note="Arterials, live congestion and AI-routed emergency corridors on one map, with the forecast right underneath it.",
                facts=[("3.2M+", "Vehicles tracked", ""), ("132", "Interventions", ""), ("−24%", "Avg wait time", "a")])

# ------------------------------------------------------------------ 03 Meteor Madness
def meteor():
    rnd = random.Random(3)
    s = []
    for _ in range(170):
        x, y = rnd.uniform(0, 1000), rnd.uniform(0, 1000)
        s.append(f'<circle cx="{f(x)}" cy="{f(y)}" r="{f(rnd.uniform(.6, 1.7))}" fill="{INK}" fill-opacity="{f(rnd.uniform(.12, .5))}"/>')
    E = (560, 650); R = 235
    # orbits
    s.append(f'<ellipse cx="{E[0]}" cy="{E[1]}" rx="440" ry="120" transform="rotate(-16 {E[0]} {E[1]})" fill="none" stroke="rgba(234,230,221,.22)" stroke-dasharray="2 9" stroke-width="1.5"/>')
    s.append(f'<ellipse cx="{E[0]}" cy="{E[1]}" rx="340" ry="86" transform="rotate(-16 {E[0]} {E[1]})" class="sh"/>')
    mx = E[0] + math.cos(math.radians(196)) * 440
    my = E[1] + math.sin(math.radians(196)) * 120
    # rotate moon point by -16°
    a = math.radians(-16)
    mx2 = E[0] + (mx - E[0]) * math.cos(a) - (my - E[1]) * math.sin(a)
    my2 = E[1] + (mx - E[0]) * math.sin(a) + (my - E[1]) * math.cos(a)
    s.append(f'<circle cx="{f(mx2)}" cy="{f(my2)}" r="15" fill="{PANEL2}" stroke="rgba(234,230,221,.5)" stroke-width="1.5"/>')
    s.append(T(mx2, my2 + 38, "MOON", size=10, anchor="middle"))
    # globe
    s.append(f'<circle cx="{E[0]}" cy="{E[1]}" r="{R + 16}" fill="none" stroke="rgba(234,230,221,.06)" stroke-width="14"/>')
    s.append(f'<clipPath id="globe"><circle cx="{E[0]}" cy="{E[1]}" r="{R}"/></clipPath>')
    s.append(f'<circle cx="{E[0]}" cy="{E[1]}" r="{R}" fill="{PANEL}"/>')
    gl = [f'<g clip-path="url(#globe)"><g transform="rotate(-18 {E[0]} {E[1]})">']
    for lat in range(-75, 90, 15):
        y = E[1] + R * math.sin(math.radians(lat))
        rx = R * math.cos(math.radians(lat))
        gl.append(f'<ellipse cx="{E[0]}" cy="{f(y)}" rx="{f(rx)}" ry="{f(rx * .16)}" class="sh" stroke-opacity="1.6"/>')
    for lon in range(15, 90, 15):
        rx = R * math.cos(math.radians(lon))
        gl.append(f'<ellipse cx="{E[0]}" cy="{E[1]}" rx="{f(rx)}" ry="{R}" class="sh"/>')
    gl.append(f'<line x1="{E[0]}" y1="{E[1] - R}" x2="{E[0]}" y2="{E[1] + R}" class="sh"/>')
    gl.append('</g>')
    # terminator shading
    gl.append(f'<circle cx="{E[0] + 120}" cy="{E[1] + 70}" r="{R}" fill="#0c0c0a" fill-opacity=".55"/>')
    # impact
    ia = math.radians(228)
    P = (E[0] + math.cos(ia) * R * .93, E[1] + math.sin(ia) * R * .93)
    for r, o in ((26, .9), (50, .6), (80, .38), (118, .2), (160, .1)):
        gl.append(f'<circle cx="{f(P[0])}" cy="{f(P[1])}" r="{r}" fill="none" stroke="{ACC}" stroke-opacity="{o}" stroke-width="2"/>')
    gl.append('</g>')
    s += gl
    s.append(f'<circle cx="{E[0]}" cy="{E[1]}" r="{R}" class="s"/>')
    # trajectory
    S = (950, 70); K = (700, 120)
    def q(t): return bez(S, K, P, t)
    dash = [q(i / 60) for i in range(0, 43)]
    solid = [q(i / 60) for i in range(42, 61)]
    s.append(f'<path d="{path_from(dash)}" fill="none" stroke="{ACC}" stroke-width="2.5" stroke-dasharray="7 8"/>')
    s.append(f'<path d="{path_from(solid)}" fill="none" stroke="{ACC}" stroke-width="3.5" stroke-linecap="round"/>')
    for t, lab in ((.18, "T−06:00"), (.42, "T−03:00"), (.66, "T−00:30")):
        x, y = q(t)
        s.append(f'<circle cx="{f(x)}" cy="{f(y)}" r="4" fill="{BG}" stroke="{ACC}" stroke-width="2"/>')
        s.append(T(x + 12, y + 22, lab, size=10, fill=INK))
    s.append(f'<circle cx="{f(P[0])}" cy="{f(P[1])}" r="8" fill="{ACC}"/>')
    # asteroid
    pts = []
    for k in range(9):
        a = k / 9 * 2 * math.pi
        rr = 17 * (0.72 + rnd.random() * 0.4)
        pts.append((S[0] + math.cos(a) * rr, S[1] + math.sin(a) * rr))
    s.append(f'<path d="{path_from(pts, True)}" fill="#2a2a24" stroke="{INK}" stroke-width="1.5"/>')
    for k, l in ((-10, 46), (0, 66), (10, 40)):
        s.append(f'<line x1="{S[0] + 22 + k * .3}" y1="{S[1] - 14 + k}" x2="{S[0] + 22 + l}" y2="{S[1] - 30 + k - l * .2}" class="sd"/>')
    # readouts
    rows = (("IMPACT ENERGY", "1.14e+21 J"), ("CRATER DIAMETER", "8.65 km"), ("SHOCKWAVE RADIUS", "102.0 km"), ("ENTRY · VELOCITY", "45° · 17.8 km/s"))
    for i, (l, v) in enumerate(rows):
        y = 70 + i * 92
        if i: s.append(f'<line x1="40" y1="{y - 22}" x2="330" y2="{y - 22}" class="sh"/>')
        s.append(T(40, y, l, size=11))
        s.append(T(40, y + 44, v, cls="tg", size=38, fill=ACC if i == 1 else INK))
    s.append(f'<path d="M330 158 H370 L{f(P[0] - 6)} {f(P[1] - 8)}" fill="none" stroke="rgba(234,230,221,.4)" stroke-dasharray="3 5"/>')
    # scale bar + material
    s.append('<path d="M40 960 V950 M40 955 H200 M120 950 V960 M200 950 V960" class="sd"/>')
    s.append(T(40, 938, "1,000 KM", size=10))
    s.append(T(960, 960, "OCEAN IMPACT · METALLIC 7800 KG/M³", size=10, anchor="end"))
    return page(title="Meteor Madness", svg="".join(s),
                tl="003 / <b>Meteor Madness</b>", tr='<span class="a">★</span> NASA Space Apps 2025',
                bl="Fig. 03 — Impact model", br="D.K. — Selected work", vb="20 40 990 940",
                kicker="Fig. 03 — Impact model",
                caption="From a NEO in real NASA data to a crater you can measure.",
                note="Size, velocity, angle and composition feed one trajectory; the readouts and shockwave rings update as you change them.",
                facts=[("Real", "NASA NEO data", ""), ("3D", "Orbital sim", ""), ("Global", "Space Apps nominee", "a")])

# ------------------------------------------------------------------ 04 Blends app
def phone(x, y, w=330, h=690):
    o = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="50" fill="{PANEL}" class="s"/>',
         f'<rect x="{x + 10}" y="{y + 10}" width="{w - 20}" height="{h - 20}" rx="42" fill="none" stroke="rgba(234,230,221,.08)"/>',
         f'<rect x="{x + w / 2 - 48}" y="{y + 22}" width="96" height="26" rx="13" fill="{BG}"/>',
         T(x + 40, y + 42, "9:41", size=12, fill=INK)]
    for i in range(4):
        o.append(f'<rect x="{x + w - 70 + i * 7}" y="{y + 42 - 4 - i * 2.5}" width="4" height="{4 + i * 2.5}" rx="1" fill="{INK}"/>')
    return "".join(o)

def tabbar(x, y, w, active, glyph="search"):
    o = [f'<line x1="{x + 24}" y1="{y}" x2="{x + w - 24}" y2="{y}" class="sh"/>']
    for i in range(5):
        cx = x + 50 + i * (w - 100) / 4
        if i == active:
            o.append(f'<circle cx="{f(cx)}" cy="{y + 36}" r="22" fill="{ACC}"/>')
            if glyph == "search":
                o.append(f'<circle cx="{f(cx - 2)}" cy="{y + 34}" r="7" fill="none" stroke="{BG}" stroke-width="2.2"/>')
                o.append(f'<line x1="{f(cx + 3)}" y1="{y + 39}" x2="{f(cx + 8)}" y2="{y + 44}" stroke="{BG}" stroke-width="2.2" stroke-linecap="round"/>')
            else:  # ticket
                o.append(f'<rect x="{f(cx - 10)}" y="{y + 29}" width="20" height="14" rx="3" fill="none" stroke="{BG}" stroke-width="2.2"/>')
                o.append(f'<line x1="{f(cx - 2)}" y1="{y + 29}" x2="{f(cx - 2)}" y2="{y + 43}" stroke="{BG}" stroke-width="1.6" stroke-dasharray="2 2"/>')
        else:
            o.append(f'<rect x="{f(cx - 9)}" y="{y + 27}" width="18" height="18" rx="5" fill="none" stroke="rgba(234,230,221,.35)" stroke-width="1.6"/>')
    return "".join(o)

def blends_app():
    rnd = random.Random(11)
    s = []
    # phone 1 — explore
    X, Y = 110, 160
    s.append(phone(X, Y))
    s.append(f'<clipPath id="scr1"><rect x="{X + 10}" y="{Y + 10}" width="310" height="670" rx="42"/></clipPath>')
    lx = X + 28
    p = [f'<g clip-path="url(#scr1)">']
    p.append(T(lx, Y + 92, "BENGALURU ▾", size=10))
    p.append(T(lx, Y + 134, "Find your next", cls="tg", size=33))
    p.append(f'<text x="{lx}" y="{Y + 170}" class="tg" style="font-size:33px"><tspan fill="{ACC}">experience.</tspan></text>')
    p.append(f'<rect x="{lx}" y="{Y + 192}" width="274" height="44" rx="22" fill="{PANEL2}"/>')
    p.append(f'<circle cx="{lx + 24}" cy="{Y + 212}" r="7" fill="none" stroke="{DIM}" stroke-width="2"/>')
    p.append(f'<line x1="{lx + 29}" y1="{Y + 217}" x2="{lx + 34}" y2="{Y + 222}" stroke="{DIM}" stroke-width="2" stroke-linecap="round"/>')
    p.append(T(lx + 44, Y + 219, "Search events, clubs…", cls="ts", size=15, fill=DIM))
    cx = lx
    for i, (l, w) in enumerate((("ALL", 50), ("MUSIC", 72), ("TECH", 62), ("FASHION", 86))):
        p.append(pill(cx, Y + 252, w, 30, l, filled=(i == 0), size=10))
        cx += w + 8
    p.append(T(lx, Y + 322, "TRENDING NOW", size=10, fill=INK))
    p.append(T(lx + 274, Y + 322, "SEE ALL", size=10, anchor="end", fill=ACC))
    for i, (img, date, title, meta) in enumerate((("hatch", "MAR 15", "Neon Nights", "DELHI UNIV."),
                                                   ("hatchAcc", "MAR 22", "HackBlitz", "IIT BOMBAY"))):
        cx = lx + i * 141
        p.append(f'<rect x="{cx}" y="{Y + 336}" width="133" height="196" rx="14" fill="{PANEL2}"/>')
        p.append(f'<rect x="{cx + 8}" y="{Y + 344}" width="117" height="118" rx="10" fill="url(#{img})"/>')
        p.append(f'<rect x="{cx + 14}" y="{Y + 350}" width="58" height="22" rx="11" fill="{BG}"/>')
        p.append(T(cx + 43, Y + 365, date, size=9, anchor="middle", fill=INK))
        p.append(T(cx + 12, Y + 492, title, cls="ts", size=15, extra=' font-weight="500"'))
        p.append(T(cx + 12, Y + 514, meta, size=9))
    p.append(f'<rect x="{lx}" y="{Y + 548}" width="274" height="62" rx="14" fill="{PANEL2}"/>')
    p.append(f'<rect x="{lx + 9}" y="{Y + 557}" width="44" height="44" rx="10" fill="url(#hatch)"/>')
    p.append(T(lx + 66, Y + 576, "Fashion Week", cls="ts", size=15, extra=' font-weight="500"'))
    p.append(T(lx + 66, Y + 596, "APR 05 · DSU", size=9))
    p.append(T(lx + 262, Y + 586, "→", cls="ts", size=16, anchor="end", fill=DIM))
    p.append(tabbar(X, Y + 616, 330, 2))
    p.append('</g>')
    s += p
    # phone 2 — ticket
    X2, Y2 = 560, 80
    s.append(phone(X2, Y2))
    lx = X2 + 28
    q = []
    q.append(T(lx, Y2 + 92, "YOUR PASSES", size=10))
    q.append(T(lx, Y2 + 134, "My tickets", cls="tg", size=33))
    q.append(f'<rect x="{lx}" y="{Y2 + 158}" width="274" height="40" rx="20" fill="{PANEL2}"/>')
    q.append(f'<rect x="{lx + 4}" y="{Y2 + 162}" width="133" height="32" rx="16" fill="{ACC}"/>')
    q.append(T(lx + 70, Y2 + 182, "UPCOMING · 2", size=10, anchor="middle", fill=BG))
    q.append(T(lx + 206, Y2 + 182, "PAST", size=10, anchor="middle"))
    ty, th, tw, n = Y2 + 222, 330, 274, 222  # ticket, notch at y=ty+n
    d = (f"M{lx + 14} {ty} H{lx + tw - 14} Q{lx + tw} {ty} {lx + tw} {ty + 14} V{ty + n - 14} "
         f"A14 14 0 0 0 {lx + tw} {ty + n + 14} V{ty + th - 14} Q{lx + tw} {ty + th} {lx + tw - 14} {ty + th} "
         f"H{lx + 14} Q{lx} {ty + th} {lx} {ty + th - 14} V{ty + n + 14} A14 14 0 0 0 {lx} {ty + n - 14} "
         f"V{ty + 14} Q{lx} {ty} {lx + 14} {ty} Z")
    q.append(f'<path d="{d}" fill="{PANEL2}" stroke="rgba(234,230,221,.3)" stroke-width="1.4"/>')
    q.append(f'<rect x="{lx + 10}" y="{ty + 10}" width="{tw - 20}" height="92" rx="10" fill="url(#hatchAcc)"/>')
    q.append(f'<rect x="{lx + 18}" y="{ty + 18}" width="54" height="22" rx="11" fill="{BG}"/>')
    q.append(T(lx + 45, ty + 33, "LIVE", size=9, anchor="middle", fill=ACC))
    q.append(T(lx + 16, ty + 146, "HackBlitz 2026", cls="tg", size=29))
    q.append(T(lx + 16, ty + 172, "IIT BOMBAY · MAR 22, 2026", size=9))
    q.append(T(lx + 16, ty + 202, "1 × PASS", size=9, fill=INK))
    q.append(T(lx + tw - 16, ty + 202, "GATE B", size=9, anchor="end", fill=INK))
    q.append(f'<line x1="{lx + 22}" y1="{ty + n}" x2="{lx + tw - 22}" y2="{ty + n}" stroke="rgba(234,230,221,.35)" stroke-dasharray="5 6"/>')
    bx = lx + 24
    while bx < lx + tw - 26:
        w = rnd.choice((2, 2, 3, 4, 5))
        q.append(f'<rect x="{bx}" y="{ty + n + 22}" width="{w}" height="56" fill="{INK}"/>')
        bx += w + rnd.choice((2, 3, 4))
    q.append(T(lx + tw / 2, ty + n + 98, "BLN-HCK-2026-4821", size=10, anchor="middle"))
    q.append(f'<rect x="{lx}" y="{Y2 + 572}" width="274" height="46" rx="23" fill="{INK}"/>')
    q.append(T(lx + 137, Y2 + 600, "Add to Wallet", cls="ts", size=15, anchor="middle", fill=BG, extra=' font-weight="500"'))
    q.append(tabbar(X2, Y2 + 616, 330, 3, "ticket"))
    s += q
    # flow connector
    s.append(f'<path d="M418 590 C500 590 490 420 574 420" fill="none" stroke="{ACC}" stroke-width="2.5" stroke-dasharray="7 6" marker-end="url(#arrow)"/>')
    s.append(f'<rect x="440" y="486" width="104" height="26" rx="13" fill="{BG}" stroke="{ACC}" stroke-width="1.4"/>')
    s.append(T(492, 503, "TAP · BOOK", size=10, anchor="middle", fill=ACC))
    # captions
    s.append(T(X, 892, "01 — EXPLORE", size=11, fill=INK))
    s.append(T(X2, 812, "02 — MY TICKETS", size=11, fill=INK))
    s.append(T(X2, 836, "390 × 844 · iOS", size=10))
    return page(title="Blends App", svg="".join(s),
                tl="004 / <b>Blends App</b>", tr="iOS &amp; Android prototype",
                bl="Fig. 04 — Explore → Ticket", br="D.K. — Selected work", vb="80 60 840 860",
                kicker="Fig. 04 — Core flow",
                caption="Two taps from something trending to a pass in your wallet.",
                note="Explore surfaces what is happening near campus; booking lands straight in My Tickets, ready at the gate.",
                facts=[("Discover", "Events", ""), ("Join", "Clubs", ""), ("Manage", "Passes", "a")])

PLATES = {"blends-website": blends_web, "traffic-ai": traffic, "meteor-madness": meteor, "blends-app": blends_app}

if __name__ == "__main__":
    for k, fn in PLATES.items():
        with open(os.path.join(HERE, f"{k}.html"), "w") as fh:
            fh.write(fn())
        print("wrote", k)
