# US Civil War Risk

A browser-based **60-territory, 9-region** modern US Civil War Risk board game built with plain HTML, CSS, and JavaScript for GitHub Pages. No build step or external framework required.

## Features (v1)

- **60 Territories across 9 Regions:** Northeast, Mid-Atlantic & Capital, Deep South, Florida & Gulf, Great Lakes, Plains & Heartland, Texas & South Central, Mountain West, and Pacific & California (including California split into Northern CA, Bay Area & Valley, and Los Angeles & SoCal).
- **Federal Government Scaling:** Always present in every 2–6 player campaign. Starting territory count scales with total factions across the 60-tile map (2P: 30, 3P: 20, 4P: 15, 5P: 12, 6P: 10), expanding outward from its **6 fixed core sites** — each fortified with a **+2 starting garrison bonus**:
  - **D.C. & Northern VA** (Pentagon / Capitol)
  - **Virginia & Hampton Roads** (Norfolk Naval Base)
  - **Maryland & Chesapeake** (Ft. Meade)
  - **Hudson Valley** (West Point)
  - **Colorado Front Range** (NORAD / Cheyenne Mountain)
  - **Space Coast** (Cape Canaveral)
- **Full Classic Risk Rules:**
  - Reinforcements: `max(3, floor(territories ÷ 3))` + region bonuses + escalating command card set trade-ins (4, 6, 8, 10, 12, 15, +5 each set).
  - Attack: up to 3 attacker dice vs up to 2 defender dice (ties favor defender), single-roll or **Auto-Blitz**, plus interactive troop advance slider.
  - Fortify: once per turn between connected owned territories.
- **Pass-and-Play & AI Opponents:** Configure any mix of Human and AI factions for 2–6 players.
- **Mobile-friendly & Theme Toggle:** Responsive layout, zoom/pan map controls, light and dark mode persisted in `localStorage`.
- **Landmark Capitals:** NYC, Chicago, Los Angeles, Austin, Washington D.C., Seattle, and Miami are marked with `◆` landmarks (ready for optional rules in a future update).

## Planned Optional Modules (from design notes)

Not enabled in v1 so core play stays fast and balanced:
- Capital capture bonuses
- Urban Warfare (+1 defense in major city tiles)
- Airports (airlift reinforcements/attacks)
- Alliance System (temporary truces / coalitions)
- Limited Resources (supply/fuel constraints)

## Run Locally

Serve the folder with a local HTTP server (required to load `data/map.json`):

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Rebuild the Map Data

`data/map.json` is generated deterministically from `tools/build_map.py` (pure Python, zero external dependencies):

```bash
python tools/build_map.py
```

The script clips Voronoi polygons across the 60 territory seeds, checks full graph connectivity via BFS, and verifies symmetric adjacencies.

## Credits & Accuracy Note

The map geometry in `data/map.json` is a stylized Voronoi tactical board approximation created specifically for gameplay balance and mobile readability — not a surveyed geographic boundary dataset.
