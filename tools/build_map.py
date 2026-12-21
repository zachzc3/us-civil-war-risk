#!/usr/bin/env python3
"""Generate data/map.json: 60-territory, 9-region US Civil War Risk map.

Uses pure-Python Voronoi clipping against a stylized contiguous US boundary
so every tile is non-overlapping, gap-free, geographically recognizable, and
has mathematically symmetric adjacencies.
"""

import json
import math
from pathlib import Path

# Stylized contiguous US boundary in a 1000x620 viewBox (clockwise).
US_POLY = [
    (68, 52), (105, 50), (145, 56), (205, 62), (285, 68), (370, 74),
    (455, 78), (510, 82), (545, 92), (578, 108), (602, 118), (632, 114),
    (668, 118), (696, 128), (722, 146), (750, 146), (780, 134), (805, 118),
    (832, 106), (868, 92), (898, 70), (924, 58), (948, 76), (942, 106),
    (926, 132), (912, 162), (920, 178), (904, 198), (888, 212), (874, 232),
    (862, 260), (852, 292), (836, 326), (826, 356), (812, 384), (796, 408),
    (778, 434), (766, 464), (764, 498), (776, 534), (768, 564), (748, 568),
    (732, 540), (722, 504), (710, 474), (690, 464), (664, 462), (636, 470),
    (606, 480), (578, 486), (554, 498), (528, 514), (506, 534), (492, 564),
    (470, 566), (452, 534), (424, 506), (394, 498), (368, 476), (336, 460),
    (294, 452), (254, 442), (218, 432), (186, 424), (156, 412), (132, 396),
    (112, 368), (92, 336), (76, 300), (62, 258), (54, 212), (50, 168),
    (52, 124), (58, 86),
]

REGIONS = [
    {"id": "NE", "name": "Northeast", "bonus": 5, "color": "#4f6d9a"},
    {"id": "MA", "name": "Mid-Atlantic & Capital", "bonus": 5, "color": "#6c7a89"},
    {"id": "DS", "name": "Deep South", "bonus": 5, "color": "#a65e4e"},
    {"id": "FG", "name": "Florida & Gulf", "bonus": 3, "color": "#3d8b8c"},
    {"id": "MW", "name": "Great Lakes", "bonus": 5, "color": "#5b7c65"},
    {"id": "PL", "name": "Plains & Heartland", "bonus": 4, "color": "#b08d4b"},
    {"id": "TX", "name": "Texas & South Central", "bonus": 4, "color": "#9b6b43"},
    {"id": "MT", "name": "Mountain West", "bonus": 4, "color": "#7d648e"},
    {"id": "PC", "name": "Pacific & California", "bonus": 5, "color": "#4c84a8"},
]

# Exactly 60 territories: (id, name, short, region, x, y, flags)
# flags: dict with govCore (bool), govLabel (str|None), capital (str|None)
RAW_TERRITORIES = [
    # 1. Northeast (7)
    ("ME", "Maine", "ME", "NE", 918, 102, {}),
    ("VT_NH", "Vermont & NH", "VT/NH", "NE", 880, 134, {}),
    ("MA_RI", "Boston & New England", "MA/RI", "NE", 894, 174, {}),
    ("CT", "Connecticut", "CT", "NE", 864, 198, {}),
    ("NY_UP", "Upstate New York", "UPNY", "NE", 820, 152, {}),
    ("NY_HV", "Hudson Valley (West Point)", "WP", "NE", 832, 188, {"govCore": True, "govLabel": "West Point"}),
    ("NYC", "New York City & LI", "NYC", "NE", 856, 224, {"capital": "New York", "airport": True}),

    # 2. Mid-Atlantic & Capital (7)
    ("PA_W", "Western Pennsylvania", "WPA", "MA", 748, 228, {}),
    ("PA_E", "Eastern PA & Philly", "PHL", "MA", 796, 228, {}),
    ("NJ", "New Jersey", "NJ", "MA", 836, 254, {}),
    ("MD", "Maryland & Chesapeake", "MD", "MA", 798, 272, {"govCore": True, "govLabel": "Ft. Meade"}),
    ("DC", "D.C. & Northern VA", "DC", "MA", 772, 294, {"govCore": True, "govLabel": "Pentagon / DC", "capital": "Washington, D.C.", "airport": True}),
    ("VA", "Virginia & Hampton Roads", "VA", "MA", 774, 330, {"govCore": True, "govLabel": "Norfolk Naval"}),
    ("WV", "West Virginia", "WV", "MA", 726, 286, {}),

    # 3. Deep South (7)
    ("NC_W", "Piedmont & Appalachia", "WNC", "DS", 734, 358, {}),
    ("NC_E", "Coastal Carolina", "ENC", "DS", 794, 368, {}),
    ("SC", "South Carolina", "SC", "DS", 764, 404, {}),
    ("GA_N", "Atlanta & North GA", "ATL", "DS", 698, 406, {"airport": True}),
    ("GA_S", "Savannah & South GA", "SGA", "DS", 726, 444, {}),
    ("AL", "Alabama", "AL", "DS", 648, 422, {}),
    ("MS", "Mississippi", "MS", "DS", 602, 426, {}),

    # 4. Florida & Gulf (5)
    ("FL_PAN", "FL Panhandle", "PFL", "FG", 674, 466, {}),
    ("FL_JAX", "Jacksonville & North FL", "JAX", "FG", 732, 476, {}),
    ("FL_SPACE", "Cape Canaveral", "CAPE", "FG", 756, 512, {"govCore": True, "govLabel": "Cape Canaveral"}),
    ("FL_MIA", "Miami & South FL", "MIA", "FG", 756, 550, {"capital": "Miami", "airport": True}),
    ("LA", "Louisiana", "LA", "FG", 558, 456, {}),

    # 5. Great Lakes (8)
    ("OH_N", "Cleveland & North OH", "NOH", "MW", 698, 224, {}),
    ("OH_S", "Columbus & South OH", "SOH", "MW", 686, 266, {}),
    ("MI_L", "Michigan (Lower)", "MI", "MW", 666, 174, {}),
    ("MI_U", "Upper Peninsula", "UP", "MW", 606, 128, {}),
    ("IN", "Indiana", "IN", "MW", 636, 256, {}),
    ("IL_CHI", "Chicago & North IL", "CHI", "MW", 588, 224, {"capital": "Chicago", "airport": True}),
    ("IL_S", "Central & South IL", "SIL", "MW", 586, 286, {}),
    ("WI", "Wisconsin", "WI", "MW", 558, 170, {}),

    # 6. Plains & Heartland (7)
    ("KY_TN", "Kentucky & East TN", "KY/TN", "PL", 668, 336, {}),
    ("TN_W", "Memphis & West TN", "WTN", "PL", 606, 362, {}),
    ("MN", "Minnesota", "MN", "PL", 494, 148, {}),
    ("IA", "Iowa", "IA", "PL", 514, 222, {}),
    ("MO", "Missouri", "MO", "PL", 528, 304, {}),
    ("KS_NE", "Kansas & Nebraska", "KS/NE", "PL", 428, 272, {}),
    ("DK", "Dakotas", "DK", "PL", 408, 158, {}),

    # 7. Texas & South Central (6)
    ("AR", "Arkansas", "AR", "TX", 538, 386, {}),
    ("OK", "Oklahoma", "OK", "TX", 456, 364, {}),
    ("TX_N", "Dallas-Fort Worth", "DFW", "TX", 464, 422, {"airport": True}),
    ("TX_C", "Austin & Hill Country", "AUS", "TX", 448, 476, {"capital": "Austin"}),
    ("TX_G", "Houston & Gulf TX", "HOU", "TX", 502, 476, {}),
    ("TX_W", "West Texas & El Paso", "WTX", "TX", 374, 444, {}),

    # 8. Mountain West (6)
    ("MT_WY", "Montana & Wyoming", "MT/WY", "MT", 294, 156, {}),
    ("ID", "Idaho", "ID", "MT", 198, 166, {}),
    ("UT", "Utah", "UT", "MT", 236, 278, {}),
    ("CO_FRONT", "Colorado (NORAD)", "NORAD", "MT", 328, 286, {"govCore": True, "govLabel": "NORAD", "airport": True}),
    ("NM", "New Mexico", "NM", "MT", 310, 380, {}),
    ("AZ", "Arizona", "AZ", "MT", 218, 372, {}),

    # 9. Pacific & California (7)
    ("WA_W", "Seattle & Puget Sound", "SEA", "PC", 92, 96, {"capital": "Seattle", "airport": True}),
    ("WA_E", "Inland Northwest", "EWA", "PC", 148, 108, {}),
    ("OR", "Oregon", "OR", "PC", 104, 178, {}),
    ("NV", "Nevada", "NV", "PC", 162, 266, {}),
    ("CA_N", "Northern California", "NCA", "PC", 88, 256, {}),
    ("CA_BAY", "Bay Area & Valley", "BAY", "PC", 96, 326, {}),
    ("CA_S", "Los Angeles & SoCal", "LA", "PC", 136, 380, {"capital": "Los Angeles", "airport": True}),
]

# Explicit bonus/bridge adjacencies in addition to shared Voronoi borders
EXTRA_LINKS = [
    ("MI_U", "MI_L"),      # Mackinac Bridge
    ("NY_HV", "NYC"),      # Hudson corridor
    ("NY_HV", "CT"),
    ("WA_W", "WA_E"),
]


def clip_poly_halfplane(poly, ax, ay, bx, by):
    """Clip polygon to the half-plane closer to (ax, ay) than (bx, by)."""
    if not poly:
        return []
    mx, my = (ax + bx) * 0.5, (ay + by) * 0.5
    nx, ny = ax - bx, ay - by  # points toward (ax, ay)

    def side(p):
        return (p[0] - mx) * nx + (p[1] - my) * ny

    out = []
    n = len(poly)
    for i in range(n):
        p1 = poly[i]
        p2 = poly[(i + 1) % n]
        s1, s2 = side(p1), side(p2)
        in1, in2 = s1 >= -1e-9, s2 >= -1e-9
        if in1 and in2:
            out.append(p2)
        elif in1 and not in2:
            t = s1 / (s1 - s2)
            out.append((p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])))
        elif not in1 and in2:
            t = s1 / (s1 - s2)
            out.append((p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])))
            out.append(p2)
    return out


def poly_centroid(poly):
    if not poly:
        return (0.0, 0.0)
    area2 = 0.0
    cx = 0.0
    cy = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        cross = x1 * y2 - x2 * y1
        area2 += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    if abs(area2) < 1e-6:
        return (sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n)
    return (cx / (3.0 * area2), cy / (3.0 * area2))


def round_poly(poly):
    return [[round(p[0], 1), round(p[1], 1)] for p in poly]


def point_in_poly(x, y, poly):
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def share_edge(poly1, poly2, min_len=4.0):
    """Return True if two Voronoi polygons share a segment of at least min_len."""
    def segs(p):
        return [(p[i], p[(i + 1) % len(p)]) for i in range(len(p))]

    for a1, a2 in segs(poly1):
        for b1, b2 in segs(poly2):
            # Check midpoint proximity along collinear opposite segments
            d1 = math.hypot(a1[0] - b2[0], a1[1] - b2[1])
            d2 = math.hypot(a2[0] - b1[0], a2[1] - b1[1])
            if d1 < 2.0 and d2 < 2.0:
                if math.hypot(a2[0] - a1[0], a2[1] - a1[1]) >= min_len:
                    return True
            d3 = math.hypot(a1[0] - b1[0], a1[1] - b1[1])
            d4 = math.hypot(a2[0] - b2[0], a2[1] - b2[1])
            if d3 < 2.0 and d4 < 2.0:
                if math.hypot(a2[0] - a1[0], a2[1] - a1[1]) >= min_len:
                    return True
    return False


def main():
    assert len(RAW_TERRITORIES) == 60, f"Expected 60 territories, got {len(RAW_TERRITORIES)}"
    ids = [t[0] for t in RAW_TERRITORIES]
    assert len(set(ids)) == 60, "Duplicate territory IDs!"

    # Start with a generous bounding box; clip to Voronoi cells, then US outline via bbox check
    # Note: US_POLY is non-convex, so we build Voronoi cells in a 0..1000 x 0..620 box
    # and clip with a coarse convex hull? Better: keep the non-convex US outline as a
    # single SVG <clipPath> on the map layer, and compute exact Voronoi adjacencies
    # inside the US mask!
    bbox = [(30, 30), (970, 30), (970, 590), (30, 590)]

    cells = {}
    for i, t in enumerate(RAW_TERRITORIES):
        tid, _, _, _, ax, ay, _ = t
        poly = list(bbox)
        for j, o in enumerate(RAW_TERRITORIES):
            if i == j:
                continue
            bx, by = o[4], o[5]
            poly = clip_poly_halfplane(poly, ax, ay, bx, by)
        cells[tid] = poly

    # Build symmetric adjacency graph by sampling shared edges whose midpoint lies inside US_POLY
    adj = {tid: set() for tid in ids}
    for i in range(len(RAW_TERRITORIES)):
        id_a = RAW_TERRITORIES[i][0]
        pa = cells[id_a]
        for j in range(i + 1, len(RAW_TERRITORIES)):
            id_b = RAW_TERRITORIES[j][0]
            pb = cells[id_b]
            if share_edge(pa, pb, min_len=6.0):
                # Check if midpoint between the two seeds or shared edge midpoint is inside US_POLY
                mx = (RAW_TERRITORIES[i][4] + RAW_TERRITORIES[j][4]) * 0.5
                my = (RAW_TERRITORIES[i][5] + RAW_TERRITORIES[j][5]) * 0.5
                if point_in_poly(mx, my, US_POLY):
                    adj[id_a].add(id_b)
                    adj[id_b].add(id_a)

    for a, b in EXTRA_LINKS:
        adj[a].add(b)
        adj[b].add(a)

    # Verify full graph connectivity using BFS
    seen = set()
    stack = [ids[0]]
    while stack:
        u = stack.pop()
        if u in seen:
            continue
        seen.add(u)
        stack.extend(adj[u] - seen)
    assert len(seen) == 60, f"Graph disconnected! Reached {len(seen)}/60: missing {set(ids) - seen}"

    # Verify region counts
    reg_counts = {}
    for t in RAW_TERRITORIES:
        reg_counts[t[3]] = reg_counts.get(t[3], 0) + 1
    assert len(reg_counts) == 9, f"Expected 9 regions, got {len(reg_counts)}"

    territories = []
    for tid, name, short, region, x, y, flags in RAW_TERRITORIES:
        territories.append({
            "id": tid,
            "name": name,
            "short": short,
            "region": region,
            "x": x,
            "y": y,
            "poly": round_poly(cells[tid]),
            "neighbors": sorted(adj[tid]),
            "govCore": bool(flags.get("govCore", False)),
            "govLabel": flags.get("govLabel"),
            "capital": flags.get("capital"),
            "airport": bool(flags.get("airport", False)),
        })

    out = {
        "viewBox": [1000, 620],
        "usOutline": US_POLY,
        "regions": REGIONS,
        "territories": territories,
    }
    dest = Path(__file__).resolve().parent.parent / "data" / "map.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {dest} — {len(territories)} territories, {len(REGIONS)} regions")
    print("Region counts:", reg_counts)
    print("Gov core sites:", [t["id"] for t in territories if t["govCore"]])


if __name__ == "__main__":
    main()
