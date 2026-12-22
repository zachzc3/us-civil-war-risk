# US Civil War Risk

A browser-based **60-territory, 9-region** modern US Civil War Risk board game built with plain HTML, CSS, and JavaScript for GitHub Pages. No build step or external framework required.

## Features (v3)

- **Empty Frontier Opening (new default) + Classic Full Map Toggle:**
  - **Empty Frontier:** Most of the 60-tile US map starts **unclaimed**. The Federal Government holds its **6 fixed core sites** (3–4 troops each), and each Rebel faction starts with its home **Capital**. Rebels with exposed homes also get more troops and some outposts. Each turn a faction can claim up to **3** adjacent unclaimed tiles with **no dice**.
  - **Classic Full Map:** Optional toggle in Setup for the original full-map Turn 1 split. Rebels get extra starting troops to offset the Government's connected territory.
- **Saved campaigns:** The game saves to `localStorage` after every action and resumes on the next visit. Starting a new campaign replaces the save.
- **Rebel homes:** Heartland Coalition in Chicago, Pacific Republic in Los Angeles, Lone Star Alliance in Austin, Northern Union in New York, Southern Compact in Atlanta.
- **AI:** Goes for whole regions, masses troops on one front, breaks up rival regions, and gangs up on a runaway leader early in the game.
- **60 Territories across 9 Regions:** Northeast, Mid-Atlantic & Capital, Deep South, Florida & Gulf, Great Lakes, Plains & Heartland, Texas & South Central, Mountain West, and Pacific & California (with California split into Northern CA, Bay Area & Valley, and Los Angeles & SoCal).
- **Federal Government Core Sites (+2 start bonus each in Classic):** D.C. & Northern VA (Pentagon / Capitol), Virginia & Hampton Roads (Norfolk), Maryland & Chesapeake (Ft. Meade), Hudson Valley (West Point), Colorado Front Range (NORAD), and Cape Canaveral (Space Coast).
- **◆ Capitals (+2 troops/turn each):** NYC, Chicago, Los Angeles, Austin, Washington D.C., Seattle, Miami, and Atlanta each grant **+2 bonus troops** during Reinforce.
- **✈ Airports (Airlift):** 9 major hub tiles (NYC, Chicago, LA, Atlanta, DFW, Seattle, Miami, NORAD, DC). During Fortify, move troops between any two owned airports even if disconnected by land.
- **Full Risk Rules:** Reinforce (`max(3, floor(territories ÷ 3))` + Capital + region bonuses + escalating card sets), Expand/Attack (free-claim unclaimed tiles, or up to 3 vs 2 dice + **Auto-Blitz**), and connected Fortify/Airlift.
- **Pass-and-Play & AI Opponents:** Configure any mix of Human and AI factions for 2–6 players.
- **Watch the AI play:** Each AI move is shown one at a time with an arrow and a caption. Choose Slow, Normal, Fast or Instant, or skip to your turn. When zoomed in, the map follows the action. Your next turn lists what you lost.
- **Made for phones:** Full-height map with pinch zoom and drag to pan, badges that stay readable at any zoom, and controls pinned to the bottom of the screen.
- **Theme toggle:** Light and dark mode, saved in `localStorage`.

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

The script clips Voronoi polygons across the 60 territory seeds, and checks full graph connectivity via BFS. Two tiles are neighbors when a visible part of their shared border lies inside the US outline. Links without a land border (the Mackinac Bridge and two Atlantic sea routes) are listed in `SPECIAL_LINKS` and drawn on the map as dashed lines.

## Check the Balance

```bash
node tools/simulate.js 1000
```

This plays AI-only games with the real rules in `js/app.js` and prints win rates and game length for every setup. Starting strengths are in `BALANCE` at the top of `js/app.js`; region bonuses are in `tools/build_map.py`. Re-run it after changing either one, or the AI. Results show AI against AI, not how a human will do.

## Credits & Accuracy Note

The map geometry in `data/map.json` is a stylized Voronoi tactical board approximation created specifically for gameplay balance and mobile readability — not a surveyed geographic boundary dataset.
