# US Civil War Risk

A browser-based **60-territory, 9-region** modern US Civil War Risk board game built with plain HTML, CSS, and JavaScript for GitHub Pages. No build step or external framework required.

## Features (v2)

- **Empty Frontier Opening (new default) + Classic Full Map Toggle:**
  - **Empty Frontier:** Most of the 60-tile US map starts **unclaimed**. The Federal Government holds its **6 fixed core sites** (`5` troops each in 2P, `4` in 3P–6P), each Rebel faction starts with **1 Capital stronghold** (`5` troops), and stepping into an adjacent unclaimed tile claims it free with **no dice**.
  - **Classic Full Map:** Optional toggle in Setup for the original full-map Turn 1 split.
- **60 Territories across 9 Regions:** Northeast, Mid-Atlantic & Capital, Deep South, Florida & Gulf, Great Lakes, Plains & Heartland, Texas & South Central, Mountain West, and Pacific & California (with California split into Northern CA, Bay Area & Valley, and Los Angeles & SoCal).
- **Federal Government Core Sites (+2 start bonus each):** D.C. & Northern VA (Pentagon / Capitol), Virginia & Hampton Roads (Norfolk), Maryland & Chesapeake (Ft. Meade), Hudson Valley (West Point), Colorado Front Range (NORAD), and Cape Canaveral (Space Coast).
- **◆ Capitals (+2 troops/turn each):** NYC, Chicago, Los Angeles, Austin, Washington D.C., Seattle, and Miami each grant **+2 bonus troops** during Reinforce.
- **✈ Airports (Airlift):** 9 major hub tiles (NYC, Chicago, LA, Atlanta, DFW, Seattle, Miami, NORAD, DC). During Fortify, move troops between any two owned airports even if disconnected by land.
- **Full Risk Rules:** Reinforce (`max(3, floor(territories ÷ 3))` + Capital + region bonuses + escalating card sets), Expand/Attack (free-claim unclaimed tiles, or up to 3 vs 2 dice + **Auto-Blitz**), and connected Fortify/Airlift.
- **Pass-and-Play & AI Opponents:** Configure any mix of Human and AI factions for 2–6 players.
- **Mobile-friendly & Theme Toggle:** Responsive layout, zoom/pan map controls, light and dark mode persisted in `localStorage`.

## Planned Optional Modules (from design notes)

Not active yet:
- Urban Warfare (+1 defense in major city tiles)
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
