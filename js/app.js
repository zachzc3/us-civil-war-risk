(() => {
  "use strict";

  const FACTION_PRESETS = [
    { id: "gov", name: "Federal Government", color: "#1d4e89", ctrl: "human", isGov: true },
    { id: "f1", name: "Heartland Coalition", color: "#b23a3a", ctrl: "ai", home: "IL_CHI", outposts: ["IN", "WI", "IL_S", "IA", "MI_L", "MO", "MN", "OH_N", "OH_S"] },
    { id: "f2", name: "Pacific Republic", color: "#2d7d63", ctrl: "ai", home: "CA_S", outposts: ["CA_BAY", "NV", "CA_N", "AZ", "OR", "UT"] },
    { id: "f3", name: "Lone Star Alliance", color: "#c47427", ctrl: "ai", home: "TX_C", outposts: ["TX_N", "TX_G", "TX_W", "OK", "AR", "LA"] },
    { id: "f4", name: "Northern Union", color: "#6c4b9e", ctrl: "ai", home: "NYC", outposts: ["CT", "NJ", "MA_RI", "PA_E", "VT_NH", "NY_UP"] },
    { id: "f5", name: "Southern Compact", color: "#8c5243", ctrl: "ai", home: "GA_N", outposts: ["GA_S", "AL", "SC", "MS", "NC_W", "KY_TN"] },
  ];

  const CARD_TYPES = ["Infantry", "Armor", "Air"];
  const TRADE_VALUES = [4, 6, 8, 10, 12, 15];
  const CAPITAL_BONUS = 2;
  const CLAIMS_PER_TURN = 3;
  const OUTPOST_TROOPS = 2;
  const SAVE_KEY = "ucwr-save";

  // Starting strength by number of factions, tuned with tools/simulate.js.
  // frontier: gov = troops on each core site; rebels = home troops and number of outposts for each
  //           rebel, in preset order. Exposed homes (Chicago) start bigger than sheltered ones (LA).
  // full: rebelExtra = extra starting troops for each rebel.
  const BALANCE = {
    frontier: {
      2: { gov: 3, rebels: [{ home: 9, outposts: 5 }] },
      3: { gov: 4, rebels: [{ home: 13, outposts: 9 }, { home: 3, outposts: 0 }] },
      4: { gov: 3, rebels: [{ home: 9, outposts: 5 }, { home: 3, outposts: 0 }, { home: 8, outposts: 4 }] },
      5: { gov: 3, rebels: [{ home: 9, outposts: 5 }, { home: 3, outposts: 0 }, { home: 7, outposts: 4 }, { home: 6, outposts: 2 }] },
      6: { gov: 4, rebels: [{ home: 11, outposts: 6 }, { home: 3, outposts: 0 }, { home: 8, outposts: 5 }, { home: 5, outposts: 1 }, { home: 9, outposts: 5 }] },
    },
    full: { 2: 26, 3: 16, 4: 4, 5: 3, 6: 6 },
  };

  const state = {
    map: null,
    tById: {},
    rById: {},
    playerCount: 4,
    openingMode: "frontier", // frontier | full
    factions: [],
    owners: {},   // territoryId -> factionIndex | undefined (unclaimed)
    troops: {},   // territoryId -> int
    turnIdx: 0,
    turnNum: 1,
    phase: "setup", // setup | reinforce | attack | move | fortify | gameover
    reinforceLeft: 0,
    placePreset: 1,
    selectedId: null,
    targetId: null,
    pendingMove: null, // { from, to, min, max }
    capturedThisTurn: false,
    claimsThisTurn: 0,
    setsTraded: 0,
    log: [],
    aiSpeed: "normal",
    aiSkip: false,
    aiStep: null,
    aiFx: null,       // the AI action being shown: { kind, from, to, tiles, text }
    phone: false,
    followAi: true,
    playerView: null, // where the player had the map before it followed the AI
    zoom: 1,
    panX: 0,
    panY: 0,
    aiTimer: null,
    lastRoll: null,
  };

  const $ = (id) => document.getElementById(id);

  // ---------- Theme ----------
  function initTheme() {
    const saved = localStorage.getItem("ucwr-theme") ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", saved);
    $("btn-theme").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem("ucwr-theme", next);
    });
  }

  // ---------- Map Loading & SVG Rendering ----------
  function polyToPath(pts) {
    if (!pts.length) return "";
    return "M" + pts.map((p) => `${p[0]},${p[1]}`).join("L") + "Z";
  }

  async function loadMap() {
    const res = await fetch("data/map.json");
    if (!res.ok) throw new Error(`Failed to load map.json (${res.status})`);
    state.map = await res.json();
    state.tById = {};
    state.rById = {};
    state.map.territories.forEach((t) => { state.tById[t.id] = t; });
    state.map.regions.forEach((r) => { state.rById[r.id] = r; });

    const usD = polyToPath(state.map.usOutline);
    $("us-clip-path").setAttribute("d", usD);
    $("us-shadow").setAttribute("d", usD);
    $("us-outline").setAttribute("d", usD);

    buildSvgLayers();
    renderRegionsModal();
  }

  function buildSvgLayers() {
    const ns = "http://www.w3.org/2000/svg";
    const cellsLayer = $("layer-cells");
    const linksLayer = $("layer-links");
    const badgesLayer = $("layer-badges");
    cellsLayer.innerHTML = "";
    linksLayer.innerHTML = "";
    badgesLayer.innerHTML = "";

    // Dashed lines for bridges and sea routes between tiles with no land border
    (state.map.links || []).forEach(({ a, b, kind, via }) => {
      const ta = state.tById[a];
      const tb = state.tById[b];
      if (!ta || !tb) return;
      const line = document.createElementNS(ns, "path");
      const mid = via || [(ta.x + tb.x) / 2, (ta.y + tb.y) / 2];
      line.setAttribute("d", `M${ta.x},${ta.y}Q${mid[0]},${mid[1]} ${tb.x},${tb.y}`);
      line.setAttribute("class", `bridge-link is-${kind}`);
      linksLayer.appendChild(line);
    });

    state.map.territories.forEach((t) => {
      const poly = document.createElementNS(ns, "polygon");
      poly.setAttribute("points", t.poly.map((p) => `${p[0]},${p[1]}`).join(" "));
      poly.setAttribute("class", "tile-poly");
      poly.setAttribute("data-id", t.id);
      poly.addEventListener("click", () => onTileClick(t.id));
      cellsLayer.appendChild(poly);

      const g = document.createElementNS(ns, "g");
      g.setAttribute("class", "badge-group");
      g.setAttribute("data-id", t.id);

      const c = document.createElementNS(ns, "circle");
      c.setAttribute("cx", t.x);
      c.setAttribute("cy", t.y);
      c.setAttribute("r", t.govCore ? 12 : 10.5);
      c.setAttribute("class", "badge-circle" + (t.govCore ? " is-gov-core" : ""));
      g.appendChild(c);

      const cnt = document.createElementNS(ns, "text");
      cnt.setAttribute("x", t.x);
      cnt.setAttribute("y", t.y + 0.5);
      cnt.setAttribute("class", "badge-count");
      cnt.textContent = "1";
      g.appendChild(cnt);

      const lbl = document.createElementNS(ns, "text");
      lbl.setAttribute("x", t.x);
      lbl.setAttribute("y", t.y + (t.govCore ? 21 : 19));
      lbl.setAttribute("class", "badge-label");
      lbl.textContent = t.short;
      g.appendChild(lbl);

      if (t.govCore) {
        const star = document.createElementNS(ns, "text");
        star.setAttribute("x", t.x);
        star.setAttribute("y", t.y - 14);
        star.setAttribute("class", "badge-star");
        star.textContent = "★";
        g.appendChild(star);
      } else if (t.capital) {
        const cap = document.createElementNS(ns, "text");
        cap.setAttribute("x", t.x);
        cap.setAttribute("y", t.y - 12);
        cap.setAttribute("class", "badge-cap");
        cap.textContent = "◆";
        g.appendChild(cap);
      }

      if (t.airport) {
        const air = document.createElementNS(ns, "text");
        air.setAttribute("x", t.x + 15);
        air.setAttribute("y", t.y - 6);
        air.setAttribute("class", "badge-airport");
        air.textContent = "✈";
        g.appendChild(air);
      }

      badgesLayer.appendChild(g);
    });
  }

  // ---------- Map View ----------
  const MAX_ZOOM = 5;
  const MAP_CX = 500;
  const MAP_CY = 310;
  const phoneQuery = globalThis.matchMedia?.("(max-width: 640px)");
  let viewAnim = 0;

  // Pixels per map unit, and how many map units fit in the frame. On phones the frame is
  // taller than the map, so vh is larger than the map's own 620.
  function viewFrame() {
    const r = $("map-svg").getBoundingClientRect();
    const s = Math.min(r.width / 1000, r.height / 620) || 1;
    return { r, s, vw: r.width / s, vh: r.height / s };
  }

  function clientToMap(x, y) {
    const { r, s } = viewFrame();
    return [MAP_CX + (x - r.left - r.width / 2) / s, MAP_CY + (y - r.top - r.height / 2) / s];
  }

  function clampPan(zoom, panX, panY) {
    const { vw, vh } = viewFrame();
    const limX = Math.max(0, (1000 * zoom - vw) / 2);
    const limY = Math.max(0, (620 * zoom - vh) / 2);
    return [Math.max(-limX, Math.min(limX, panX)), Math.max(-limY, Math.min(limY, panY))];
  }

  function setView(zoom, panX, panY) {
    cancelAnimationFrame(viewAnim);
    state.zoom = Math.max(1, Math.min(MAX_ZOOM, zoom));
    [state.panX, state.panY] = clampPan(state.zoom, panX, panY);
    applyViewport();
  }

  function applyViewport() {
    // When zoomed in, a finger drag pans the map instead of scrolling the page
    $("map-svg").style.touchAction = state.zoom > 1 ? "none" : "pan-y";
    $("map-viewport").setAttribute(
      "transform",
      `translate(${MAP_CX + state.panX},${MAP_CY + state.panY}) scale(${state.zoom}) translate(${-MAP_CX},${-MAP_CY})`
    );
    scaleBadges();
  }

  // Keep troop counts readable at any zoom: grow each badge toward a set size on screen,
  // but never so far that it runs into its nearest neighbor.
  let badgeScaleKey = "";
  function scaleBadges() {
    if (!state.map) return;
    const pxPerUnit = viewFrame().s * state.zoom;
    const key = pxPerUnit.toFixed(3);
    if (key === badgeScaleKey) return;
    badgeScaleKey = key;
    document.querySelectorAll(".badge-group").forEach((g) => {
      const t = state.tById[g.dataset.id];
      t.gap ??= Math.min(...state.map.territories.filter((o) => o !== t).map((o) => Math.hypot(o.x - t.x, o.y - t.y)));
      const k = Math.max(0.7, Math.min(10 / (10.5 * pxPerUnit), Math.max(1, t.gap / 33), 2));
      g.setAttribute("transform", `translate(${t.x},${t.y}) scale(${k}) translate(${-t.x},${-t.y})`);
      g.classList.toggle("no-label", 8.5 * k * pxPerUnit < 5);
    });
  }

  // Zoom while keeping one map point under the same spot on screen
  function zoomAround(zoom, [px, py], [toX, toY] = [px, py], from = state) {
    const z = Math.max(1, Math.min(MAX_ZOOM, zoom));
    const ratio = z / from.zoom;
    setView(z, toX - MAP_CX - ratio * (px - MAP_CX - from.panX), toY - MAP_CY - ratio * (py - MAP_CY - from.panY));
  }

  // On phones, start zoomed in enough to fill the taller frame
  function homeZoom() {
    return state.phone ? Math.max(1, Math.min(2.4, viewFrame().vh / 620)) : 1;
  }

  function animatePan(panX, panY) {
    cancelAnimationFrame(viewAnim);
    const [x1, y1] = clampPan(state.zoom, panX, panY);
    if (document.hidden || globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setView(state.zoom, x1, y1);
      return;
    }
    const [x0, y0, t0] = [state.panX, state.panY, performance.now()];
    const frame = (now) => {
      const p = Math.max(0, Math.min(1, (now - t0) / 260));
      const ease = 1 - (1 - p) ** 3;
      state.panX = x0 + (x1 - x0) * ease;
      state.panY = y0 + (y1 - y0) * ease;
      applyViewport();
      if (p < 1) viewAnim = requestAnimationFrame(frame);
    };
    viewAnim = requestAnimationFrame(frame);
  }

  // Center on the middle of a faction's largest cluster of territory
  function focusFaction(fi) {
    const owned = getOwned(fi);
    const links = (id) => state.tById[id].neighbors.filter((n) => state.owners[n] === fi).length;
    const id = owned.sort((a, b) => links(b) - links(a) || state.troops[b] - state.troops[a])[0];
    const z = homeZoom();
    if (id) setView(z, -z * (state.tById[id].x - MAP_CX), -z * (state.tById[id].y - MAP_CY));
  }

  // When zoomed in, move the map so the AI's action is on screen
  function followAiAction() {
    const fx = state.aiFx;
    if (!fx || state.zoom <= 1 || !state.followAi) return;
    const ids = fx.tiles ? [fx.tiles[0]] : [fx.from, fx.to];
    const { vw, vh } = viewFrame();
    const visible = ids.every((id) => {
      const t = state.tById[id];
      return Math.abs(state.panX + state.zoom * (t.x - MAP_CX)) < vw * 0.42 &&
        Math.abs(state.panY + state.zoom * (t.y - MAP_CY)) < vh * 0.4;
    });
    if (visible) return;
    state.playerView ??= { zoom: state.zoom, panX: state.panX, panY: state.panY };
    const mid = (k) => ids.reduce((n, id) => n + state.tById[id][k], 0) / ids.length;
    animatePan(-state.zoom * (mid("x") - MAP_CX), -state.zoom * (mid("y") - MAP_CY));
  }

  function returnToPlayerView() {
    const view = state.playerView;
    state.playerView = null;
    state.followAi = true;
    if (state.phone && state.factions.filter((f) => f.ctrl === "human" && !f.eliminated).length > 1) {
      focusFaction(state.turnIdx);
    } else if (view) {
      animatePan(view.panX, view.panY);
    }
  }

  // The view belongs to the player as soon as they move it, even during an AI turn
  function playerMovedMap() {
    state.playerView = null;
    if (state.factions[state.turnIdx]?.ctrl === "ai") state.followAi = false;
  }

  function resetView() {
    const human = state.factions.findIndex((f) => f.ctrl === "human" && !f.eliminated);
    if (state.phone && human >= 0) {
      focusFaction(state.factions[state.turnIdx].ctrl === "human" ? state.turnIdx : human);
    } else {
      setView(homeZoom(), 0, 0);
    }
  }

  function initMapControls() {
    const zoomBy = (factor) => {
      playerMovedMap();
      zoomAround(state.zoom * factor, [MAP_CX, MAP_CY]);
    };
    $("zoom-in").addEventListener("click", () => zoomBy(1.4));
    $("zoom-out").addEventListener("click", () => zoomBy(1 / 1.4));
    // Switches between the whole country and the closer starting view on phones
    $("zoom-reset").addEventListener("click", () => {
      playerMovedMap();
      if (state.phone && state.zoom <= 1.01) resetView();
      else setView(1, 0, 0);
    });

    state.phone = phoneQuery.matches;
    phoneQuery.addEventListener("change", () => {
      state.phone = phoneQuery.matches;
      resetView();
    });
    window.addEventListener("resize", () => setView(state.zoom, state.panX, state.panY));

    // Leave room at the bottom of the page for the pinned controls on phones
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--panel-h", `${$("action-card").offsetHeight}px`);
    }).observe($("action-card"));

    // One finger (or the mouse) drags a zoomed map; two fingers pinch
    const svg = $("map-svg");
    const pointers = new Map();
    let gesture = null;
    let moved = false;
    const startGesture = () => {
      const pts = [...pointers.values()];
      gesture = pts.length === 0 ? null : {
        pts,
        start: { zoom: state.zoom, panX: state.panX, panY: state.panY },
      };
    };
    const middle = (pts) => clientToMap((pts[0].x + pts[1].x) / 2, (pts[0].y + pts[1].y) / 2);
    const spread = (pts) => Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));

    svg.addEventListener("pointerdown", (e) => {
      if (pointers.size === 0) moved = false;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      startGesture();
    });
    window.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const pts = [...pointers.values()];
      if (pts.length >= 2) {
        moved = true;
        playerMovedMap();
        zoomAround(gesture.start.zoom * spread(pts) / spread(gesture.pts), middle(gesture.pts), middle(pts), gesture.start);
        return;
      }
      if (state.zoom <= 1) return;
      const dx = pts[0].x - gesture.pts[0].x;
      const dy = pts[0].y - gesture.pts[0].y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      playerMovedMap();
      const { s } = viewFrame();
      setView(state.zoom, gesture.start.panX + dx / s, gesture.start.panY + dy / s);
    });
    const release = (e) => {
      if (pointers.delete(e.pointerId)) startGesture();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    // The click that ends a drag or pinch must not place troops or pick a target
    svg.addEventListener("click", (e) => {
      if (!moved) return;
      moved = false;
      e.stopPropagation();
    }, true);
  }

  // ---------- Setup ----------
  function getGovShare(n) {
    return Math.floor(60 / n);
  }

  function renderSetupSlots() {
    const n = state.playerCount;
    const govShare = getGovShare(n);
    const rem = 60 % n;
    if (state.openingMode === "frontier") {
      const { gov: govTroops, rebels } = BALANCE.frontier[n];
      $("gov-summary").innerHTML =
        `<strong>Empty Frontier (${n} factions):</strong> ` +
        `Federal Government starts with its <strong>6 fixed core sites</strong> (${govTroops} troops each). ` +
        `Rebels start with a <strong>Capital</strong>, plus <strong>outposts</strong> (${OUTPOST_TROOPS} troops each) if their home is hard to defend. ` +
        `All other tiles start <strong>unclaimed</strong> — claim up to ${CLAIMS_PER_TURN} a turn, no dice.`;
    } else {
      $("gov-summary").innerHTML =
        `<strong>Classic Full Map (${n} factions):</strong> ` +
        `Federal Government starts with <strong>${govShare + (rem > 0 ? 1 : 0)} territories</strong> ` +
        `(always including <em>D.C./NoVA, Virginia, Maryland, West Point, Colorado/NORAD, and Cape Canaveral</em>, each with <strong>+2 bonus garrison</strong>).` +
        (BALANCE.full[n] ? ` Each Rebel faction gets <strong>+${BALANCE.full[n]} extra troops</strong> to offset the Government's connected territory.` : "");
    }

    const container = $("setup-slots");
    container.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const p = FACTION_PRESETS[i];
      const homeLabel = state.openingMode === "frontier" && i > 0
        ? `${state.tById[p.home].capital}: ${BALANCE.frontier[n].rebels[i - 1].home} troops, ${BALANCE.frontier[n].rebels[i - 1].outposts} outposts`
        : "";
      const row = document.createElement("div");
      row.className = "slot-row";
      row.innerHTML = `
        <span class="swatch" style="background:${p.color}"></span>
        <input type="text" data-idx="${i}" value="${p.name}" maxlength="26" aria-label="Name for ${p.name}" />
        <select data-idx="${i}" aria-label="Control type for ${p.name}">
          <option value="human" ${p.ctrl === "human" ? "selected" : ""}>Human</option>
          <option value="ai" ${p.ctrl === "ai" ? "selected" : ""}>AI</option>
        </select>
        ${homeLabel ? `<span class="slot-home">${homeLabel}</span>` : ""}
      `;
      container.appendChild(row);
    }

    document.querySelectorAll("#player-count-btns button").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.n) === n);
    });
    document.querySelectorAll("#opening-mode-btns button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === state.openingMode);
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function startNewGame() {
    clearTimeout(state.aiTimer);
    const n = state.playerCount;
    const names = Array.from(document.querySelectorAll("#setup-slots input")).map((el) => el.value.trim() || "Faction");
    const ctrls = Array.from(document.querySelectorAll("#setup-slots select")).map((el) => el.value);

    state.factions = Array.from({ length: n }, (_, i) => ({
      id: FACTION_PRESETS[i].id,
      name: names[i],
      color: FACTION_PRESETS[i].color,
      ctrl: ctrls[i],
      isGov: i === 0,
      cards: [],
      eliminated: false,
    }));

    state.owners = {};
    state.troops = {};
    state.setsTraded = 0;
    state.log = [];
    state.phase = "setup";
    state.turnIdx = 0;
    state.turnNum = 1;
    state.selectedId = null;
    state.targetId = null;
    state.pendingMove = null;
    state.lastRoll = null;
    $("log-list").innerHTML = "";

    // 1. Always give the 6 fixed Government Core sites to Faction 0 (Federal Government)
    const govCores = state.map.territories.filter((t) => t.govCore).map((t) => t.id);

    if (state.openingMode === "frontier") {
      // Mostly empty map: Gov holds its 6 core sites; each Rebel holds 1 Capital stronghold.
      const { gov: govTroops, rebels } = BALANCE.frontier[n];
      govCores.forEach((id) => {
        state.owners[id] = 0;
        state.troops[id] = govTroops;
      });
      for (let i = 1; i < n; i++) {
        const capId = FACTION_PRESETS[i].home;
        state.owners[capId] = i;
        state.troops[capId] = rebels[i - 1].home;
        FACTION_PRESETS[i].outposts.slice(0, rebels[i - 1].outposts).forEach((id) => {
          state.owners[id] = i;
          state.troops[id] = OUTPOST_TROOPS;
        });
      }
      state.map.territories.forEach((t) => {
        if (state.owners[t.id] === undefined) {
          state.troops[t.id] = 0;
        }
      });

      $("setup-modal").classList.add("hidden");
      $("victory-modal").classList.add("hidden");
      $("btn-close-setup").classList.remove("hidden");

      const unclaimed = state.map.territories.filter((t) => state.owners[t.id] === undefined).length;
      logEvent(`Empty Frontier started (${n} factions): Gov holds 6 core sites, Rebels hold their Capitals and outposts, ${unclaimed} tiles unclaimed.`);
      beginTurn();
      return;
    }

    const govTarget = Math.floor(60 / n) + (60 % n > 0 ? 1 : 0);
    const assigned = new Set(govCores);
    govCores.forEach((id) => {
      state.owners[id] = 0;
      state.troops[id] = 4; // 2 base + 2 core garrison bonus
    });

    // 2. Expand Government organically from core sites via BFS frontier
    while (assigned.size < govTarget) {
      const frontier = [];
      assigned.forEach((id) => {
        state.tById[id].neighbors.forEach((nb) => {
          if (!assigned.has(nb) && !frontier.includes(nb)) frontier.push(nb);
        });
      });
      const pick = frontier.length
        ? frontier[Math.floor(Math.random() * frontier.length)]
        : state.map.territories.find((t) => !assigned.has(t.id)).id;
      assigned.add(pick);
      state.owners[pick] = 0;
      state.troops[pick] = 2;
    }

    // 3. Distribute remaining territories evenly among Rebel factions
    const remaining = shuffle(state.map.territories.map((t) => t.id).filter((id) => !assigned.has(id)));
    remaining.forEach((id, idx) => {
      const owner = 1 + (idx % (n - 1));
      state.owners[id] = owner;
      state.troops[id] = 2;
    });

    // Give each faction a few random extra starting troops for lively Turn 1
    const bonusPool = Math.max(4, Math.floor(18 / n));
    state.factions.forEach((_, fi) => {
      const owned = getOwned(fi);
      const extra = fi === 0 ? 0 : BALANCE.full[n];
      for (let k = 0; k < bonusPool + extra; k++) {
        const pick = owned[Math.floor(Math.random() * owned.length)];
        state.troops[pick] += 1;
      }
    });

    $("setup-modal").classList.add("hidden");
    $("victory-modal").classList.add("hidden");
    $("btn-close-setup").classList.remove("hidden");

    logEvent(`Campaign started with ${n} factions. Federal Government holds all 6 core sites (${govTarget} tiles total).`);
    beginTurn();
  }

  // ---------- Helpers ----------
  function getOwned(fi) {
    return state.map.territories.filter((t) => state.owners[t.id] === fi).map((t) => t.id);
  }

  function getTotalTroops(fi) {
    return getOwned(fi).reduce((s, id) => s + state.troops[id], 0);
  }

  function getOwnedRegions(fi) {
    return state.map.regions.filter((r) =>
      state.map.territories.filter((t) => t.region === r.id).every((t) => state.owners[t.id] === fi)
    );
  }

  function getOwnedCapitals(fi) {
    return state.map.territories.filter((t) => t.capital && state.owners[t.id] === fi);
  }

  function calcReinforcements(fi) {
    const owned = getOwned(fi).length;
    const base = Math.max(3, Math.floor(owned / 3));
    const regBonus = getOwnedRegions(fi).reduce((s, r) => s + r.bonus, 0);
    const capBonus = getOwnedCapitals(fi).length * CAPITAL_BONUS;
    return { base, regBonus, capBonus, total: base + regBonus + capBonus };
  }

  function findCardSet(cards) {
    if (cards.length < 3) return null;
    const byType = { Infantry: [], Armor: [], Air: [] };
    cards.forEach((c, i) => byType[c].push(i));
    for (const t of CARD_TYPES) {
      if (byType[t].length >= 3) return byType[t].slice(0, 3);
    }
    if (byType.Infantry.length && byType.Armor.length && byType.Air.length) {
      return [byType.Infantry[0], byType.Armor[0], byType.Air[0]];
    }
    return null;
  }

  function nextTradeBonus() {
    if (state.setsTraded < TRADE_VALUES.length) return TRADE_VALUES[state.setsTraded];
    return TRADE_VALUES[TRADE_VALUES.length - 1] + (state.setsTraded - TRADE_VALUES.length + 1) * 5;
  }

  function tradeCards(fi) {
    const f = state.factions[fi];
    const idxs = findCardSet(f.cards);
    if (!idxs) return 0;
    const bonus = nextTradeBonus();
    idxs.sort((a, b) => b - a).forEach((i) => f.cards.splice(i, 1));
    state.setsTraded += 1;
    state.reinforceLeft += bonus;
    logEvent(`${f.name} traded a command card set for +${bonus} troops.`);
    return bonus;
  }

  function isConnectedOwned(fromId, toId, fi) {
    if (fromId === toId) return false;
    const seen = new Set([fromId]);
    const q = [fromId];
    while (q.length) {
      const u = q.shift();
      for (const nb of state.tById[u].neighbors) {
        if (nb === toId && state.owners[nb] === fi) return true;
        if (!seen.has(nb) && state.owners[nb] === fi) {
          seen.add(nb);
          q.push(nb);
        }
      }
    }
    return false;
  }

  function canFortifyOrAirlift(fromId, toId, fi) {
    if (fromId === toId) return false;
    if (state.owners[fromId] !== fi || state.owners[toId] !== fi) return false;
    if (state.tById[fromId].airport && state.tById[toId].airport) return true;
    return isConnectedOwned(fromId, toId, fi);
  }

  function isAirliftPair(fromId, toId, fi) {
    return (
      state.tById[fromId].airport &&
      state.tById[toId].airport &&
      !isConnectedOwned(fromId, toId, fi)
    );
  }

  function rollDice(count) {
    const out = [];
    for (let i = 0; i < count; i++) out.push(1 + Math.floor(Math.random() * 6));
    return out.sort((a, b) => b - a);
  }

  function resolveRoll(fromId, toId) {
    const atkMax = Math.min(3, state.troops[fromId] - 1);
    const defMax = Math.min(2, state.troops[toId]);
    if (atkMax <= 0 || defMax <= 0) return null;

    const atkDice = rollDice(atkMax);
    const defDice = rollDice(defMax);
    let atkLoss = 0;
    let defLoss = 0;
    const pairs = Math.min(atkDice.length, defDice.length);
    for (let i = 0; i < pairs; i++) {
      if (atkDice[i] > defDice[i]) defLoss += 1;
      else atkLoss += 1;
    }
    state.troops[fromId] -= atkLoss;
    state.troops[toId] -= defLoss;
    state.lastRoll = { atkDice, defDice, atkLoss, defLoss, from: state.tById[fromId].short, to: state.tById[toId].short };

    if (state.troops[toId] <= 0) {
      const defenderIdx = state.owners[toId];
      const attackerIdx = state.owners[fromId];
      state.owners[toId] = attackerIdx;
      state.troops[toId] = 0;
      state.capturedThisTurn = true;
      (state.factions[defenderIdx].losses ||= []).push(state.tById[toId].name);
      logEvent(`${state.factions[attackerIdx].name} captured ${state.tById[toId].name} from ${state.factions[defenderIdx].name}!`);

      // Check elimination
      if (getOwned(defenderIdx).length === 0) {
        state.factions[defenderIdx].eliminated = true;
        const spoils = state.factions[defenderIdx].cards.splice(0);
        if (spoils.length) {
          state.factions[attackerIdx].cards.push(...spoils);
          logEvent(`${state.factions[defenderIdx].name} was eliminated! ${spoils.length} cards seized.`);
        } else {
          logEvent(`${state.factions[defenderIdx].name} was eliminated!`);
        }
      }

      // Check victory
      const alive = state.factions.filter((f) => !f.eliminated);
      if (alive.length === 1) {
        state.troops[toId] = Math.min(atkMax, state.troops[fromId] - 1) || 1;
        state.troops[fromId] -= state.troops[toId];
        state.phase = "gameover";
        clearSave();
        showVictory(alive[0]);
        render();
        return { conquered: true, minMove: 0 };
      }

      return { conquered: true, minMove: Math.min(atkMax, state.troops[fromId] - 1) };
    }
    return { conquered: false };
  }

  // ---------- Turn Lifecycle ----------
  function beginTurn() {
    if (state.phase === "gameover") return;
    while (state.factions[state.turnIdx].eliminated) {
      state.turnIdx = (state.turnIdx + 1) % state.factions.length;
    }
    const f = state.factions[state.turnIdx];
    const r = calcReinforcements(state.turnIdx);
    state.phase = "reinforce";
    state.reinforceLeft = r.total;
    state.selectedId = null;
    state.targetId = null;
    state.pendingMove = null;
    state.capturedThisTurn = false;
    state.claimsThisTurn = 0;
    state.lastRoll = null;
    state.aiFx = null;
    state.aiStep = null;

    logEvent(`— Turn ${state.turnNum}: ${f.name} (+${r.total}: ${r.base} base, +${r.capBonus} capitals, +${r.regBonus} regions).`);
    render();

    if (f.ctrl === "ai") {
      if (!hasLivingHuman()) state.aiSkip = false;
      state.aiTimer = setTimeout(playAiTurn, state.aiSkip ? 0 : Math.min(450, AI_SPEEDS[state.aiSpeed]));
    } else {
      state.aiSkip = false;
      returnToPlayerView();
    }
  }

  function endTurn() {
    if (state.phase === "gameover") return;
    const f = state.factions[state.turnIdx];
    if (state.capturedThisTurn) {
      const card = CARD_TYPES[Math.floor(Math.random() * CARD_TYPES.length)];
      f.cards.push(card);
      logEvent(`${f.name} earned a command card (${card}).`);
    }
    f.losses = [];
    const prevIdx = state.turnIdx;
    do {
      state.turnIdx = (state.turnIdx + 1) % state.factions.length;
    } while (state.factions[state.turnIdx].eliminated);
    if (state.turnIdx <= prevIdx) state.turnNum += 1;
    beginTurn();
  }

  // ---------- AI ----------
  // Share of a tile's region that fi would hold after taking that tile (1 = region complete)
  function regionShareWith(fi, id) {
    const tiles = state.map.territories.filter((t) => t.region === state.tById[id].region);
    return tiles.filter((t) => t.id === id || state.owners[t.id] === fi).length / tiles.length;
  }

  // The faction with the most territory, if it is clearly ahead of an even split
  function getLeader() {
    const counts = state.factions.map((_, i) => getOwned(i).length);
    const alive = state.factions.filter((f) => !f.eliminated).length;
    const top = Math.max(...counts);
    return top > (1.15 * counts.reduce((a, b) => a + b, 0)) / alive ? counts.indexOf(top) : -1;
  }

  // How much the AI wants an enemy tile, before considering the odds
  function targetValue(fi, id, leader) {
    const t = state.tById[id];
    const owner = state.owners[id];
    const share = regionShareWith(fi, id);
    // AIs gang up on a runaway leader early on; this fades after round 12 so games can finish
    const leaderPull = owner === leader ? Math.max(0, 14 - Math.max(0, state.turnNum - 12) * 2) : 0;
    const breaksRegion = state.map.territories.every((x) => x.region !== t.region || state.owners[x.id] === owner);
    return share * 4 + (share === 1 ? 4 : 0) + (breaksRegion ? 4 : 0) +
      (t.capital ? 2 : 0) + leaderPull;
  }

  function isEnemyTile(fi, id) {
    return state.owners[id] !== undefined && state.owners[id] !== fi;
  }

  // Plays an AI turn one visible action at a time. Each yield describes what just happened, so
  // the page can show it; the simulator just runs the steps straight through.
  function* aiTurnSteps() {
    if (state.phase === "gameover" || state.phase === "fortify") return;
    const fi = state.turnIdx;
    const f = state.factions[fi];
    const leader = getLeader();

    if (state.phase === "reinforce") {
      const before = { ...state.troops };
      // 1. Trade cards if possible
      while (findCardSet(f.cards)) {
        tradeCards(fi);
      }

      // 2. Reinforce: mass about two thirds on the most promising front, then shore up
      //    the weakest borders (Gov favors its core sites)
      const owned = getOwned(fi);
      const borders = owned.filter((id) => state.tById[id].neighbors.some((nb) => state.owners[nb] !== fi));
      const pool = borders.length ? borders : owned;
      let front = null;
      for (const id of borders) {
        for (const nb of state.tById[id].neighbors) {
          if (!isEnemyTile(fi, nb)) continue;
          const score = targetValue(fi, nb, leader) + state.troops[id] - state.troops[nb];
          if (!front || score > front.score) front = { id, score };
        }
      }
      if (front) {
        const massed = Math.ceil(state.reinforceLeft * 0.65);
        state.troops[front.id] += massed;
        state.reinforceLeft -= massed;
      }
      while (state.reinforceLeft > 0) {
        pool.sort((a, b) => {
          const scoreA = (state.tById[a].govCore && f.isGov ? -3 : 0) + state.troops[a];
          const scoreB = (state.tById[b].govCore && f.isGov ? -3 : 0) + state.troops[b];
          return scoreA - scoreB;
        });
        const pick = pool[Math.floor(Math.random() * Math.min(3, pool.length))];
        state.troops[pick] += 1;
        state.reinforceLeft -= 1;
      }

      const placed = getOwned(fi).filter((id) => state.troops[id] > before[id])
        .sort((a, b) => (state.troops[b] - before[b]) - (state.troops[a] - before[a]));
      const total = placed.reduce((n, id) => n + state.troops[id] - before[id], 0);
      state.phase = "attack";
      if (placed.length) {
        yield {
          kind: "reinforce",
          tiles: placed,
          text: `Placed ${total} troops${placed.length > 1 ? `, including ${state.troops[placed[0]] - before[placed[0]]}` : ""} in ${state.tById[placed[0]].name}.`,
        };
      }
    }

    // 3. Expand into unclaimed tiles first, then attack favorable enemy targets
    state.phase = "attack";
    let actions = 0;
    while (actions < 14 && state.phase !== "gameover") {
      // Priority A: free-claim adjacent unclaimed tiles (preferring region progress, Capitals & Airports)
      let bestClaim = null;
      for (const fromId of state.claimsThisTurn < CLAIMS_PER_TURN ? getOwned(fi) : []) {
        if (state.troops[fromId] < 2) continue;
        for (const toId of state.tById[fromId].neighbors) {
          if (state.owners[toId] !== undefined) continue;
          const t = state.tById[toId];
          const score = (t.capital ? 6 : 0) + (t.airport ? 2 : 0) + regionShareWith(fi, toId) * 8 + state.troops[fromId] * 0.1;
          if (!bestClaim || score > bestClaim.score) {
            bestClaim = { fromId, toId, score };
          }
        }
      }
      if (bestClaim) {
        actions += 1;
        const moveAmt = Math.max(1, Math.floor((state.troops[bestClaim.fromId] - 1) * 0.6));
        state.owners[bestClaim.toId] = fi;
        state.troops[bestClaim.fromId] -= moveAmt;
        state.troops[bestClaim.toId] = moveAmt;
        state.capturedThisTurn = true;
        state.claimsThisTurn += 1;
        logEvent(`${f.name} claimed ${state.tById[bestClaim.toId].name} (${moveAmt} troops).`);
        yield { kind: "claim", from: bestClaim.fromId, to: bestClaim.toId, text: `Claimed ${state.tById[bestClaim.toId].name}.` };
        continue;
      }

      // Priority B: attack favorable enemy targets
      let best = null;
      for (const fromId of getOwned(fi)) {
        if (state.troops[fromId] < 3) continue;
        for (const toId of state.tById[fromId].neighbors) {
          if (state.owners[toId] === undefined || state.owners[toId] === fi) continue;
          const diff = state.troops[fromId] - state.troops[toId];
          if (diff < 2) continue;
          const score = targetValue(fi, toId, leader) + diff;
          if (!best || score > best.score) {
            best = { fromId, toId, score };
          }
        }
      }
      if (!best) break;
      actions += 1;
      let res = null;
      const defender = state.factions[state.owners[best.toId]].name;
      while (state.troops[best.fromId] >= 2 && state.owners[best.toId] !== fi) {
        res = resolveRoll(best.fromId, best.toId);
        if (state.phase === "gameover") return;
        if (res.conquered) {
          const stillFront = state.tById[best.fromId].neighbors.some((nb) => isEnemyTile(fi, nb));
          const moveAmt = Math.max(res.minMove, Math.floor((state.troops[best.fromId] - 1) * (stillFront ? 0.7 : 1)));
          state.troops[best.fromId] -= moveAmt;
          state.troops[best.toId] += moveAmt;
          break;
        }
        if (state.troops[best.fromId] <= state.troops[best.toId]) break;
      }
      const won = state.owners[best.toId] === fi;
      const place = state.tById[best.toId].name;
      yield {
        kind: "attack",
        from: best.fromId,
        to: best.toId,
        text: won ? `Took ${place} from ${defender}.` : `Attacked ${place}, but ${defender} held it.`,
      };
    }

    state.phase = "fortify";

    // 4. Simple fortify/airlift from safest interior tile to an active border
    const myOwned = getOwned(fi);
    const interior = myOwned
      .filter((id) => state.troops[id] > 2 && state.tById[id].neighbors.every((nb) => state.owners[nb] === fi))
      .sort((a, b) => state.troops[b] - state.troops[a]);
    const threat = (id) => state.tById[id].neighbors
      .filter((nb) => isEnemyTile(fi, nb))
      .reduce((s, nb) => s + state.troops[nb], 0) - state.troops[id];
    const myBorders = myOwned
      .filter((id) => state.tById[id].neighbors.some((nb) => state.owners[nb] !== fi))
      .sort((a, b) => threat(b) - threat(a));
    if (interior.length && myBorders.length) {
      const from = interior[0];
      const to = myBorders.find((b) => canFortifyOrAirlift(from, b, fi));
      if (to) {
        const amt = state.troops[from] - 1;
        state.troops[from] -= amt;
        state.troops[to] += amt;
        if (isAirliftPair(from, to, fi)) {
          logEvent(`${f.name} airlifted ${amt} troop(s): ${state.tById[from].short} → ${state.tById[to].short}.`);
        }
        yield { kind: "move", from, to, text: `Moved ${amt} troops to ${state.tById[to].name}.` };
      }
    }
  }

  function runAiTurn() {
    const steps = aiTurnSteps();
    while (!steps.next().done);
  }

  // ---------- AI Playback ----------
  // Pause after each AI action, in milliseconds. 0 plays the whole turn at once.
  const AI_SPEEDS = { slow: 1500, normal: 800, fast: 300, instant: 0 };

  function hasLivingHuman() {
    return state.factions.some((f) => f.ctrl === "human" && !f.eliminated);
  }

  function playAiTurn() {
    const steps = aiTurnSteps();
    const step = () => {
      const pause = state.aiSkip ? 0 : AI_SPEEDS[state.aiSpeed];
      let next = steps.next();
      while (pause === 0 && !next.done) next = steps.next();
      state.aiFx = next.done ? null : next.value;
      if (state.phase === "gameover") return;
      followAiAction();
      render();
      if (next.done) state.aiTimer = setTimeout(endTurn, state.aiSkip ? 0 : Math.max(120, pause / 2));
      else state.aiTimer = setTimeout(step, pause);
      state.aiStep = next.done ? null : step;
    };
    step();
  }

  function skipToHumanTurn() {
    state.aiSkip = true;
    if (!state.aiStep) return; // between turns: the next one picks this up
    clearTimeout(state.aiTimer);
    state.aiStep();
  }

  // ---------- Interactions ----------
  function onTileClick(id) {
    state.selectedId = id;
    const f = state.factions[state.turnIdx];
    if (!f || f.ctrl === "ai" || state.phase === "setup" || state.phase === "gameover") {
      render();
      return;
    }

    if (state.phase === "reinforce") {
      if (state.owners[id] === state.turnIdx && state.reinforceLeft > 0) {
        while (f.cards.length >= 5) {
          tradeCards(state.turnIdx);
        }
        const amt = state.placePreset === "all"
          ? state.reinforceLeft
          : Math.min(state.placePreset, state.reinforceLeft);
        state.troops[id] += amt;
        state.reinforceLeft -= amt;
        // Stay here if a card set can still be traded, so the chance isn't lost
        if (state.reinforceLeft === 0 && !findCardSet(f.cards)) {
          state.phase = "attack";
          state.selectedId = null;
        }
      }
      render();
      return;
    }

    if (state.phase === "attack") {
      if (state.owners[id] === state.turnIdx) {
        state.selectedId = id;
        state.targetId = null;
      } else if (
        state.targetId !== id &&
        prevAttackSource &&
        state.owners[prevAttackSource] === state.turnIdx &&
        state.troops[prevAttackSource] >= 2 &&
        state.tById[prevAttackSource].neighbors.includes(id)
      ) {
        state.selectedId = prevAttackSource;
        state.targetId = id;
      }
      render();
      return;
    }

    if (state.phase === "fortify") {
      if (state.owners[id] === state.turnIdx) {
        if (prevAttackSource && prevAttackSource !== id && state.troops[prevAttackSource] >= 2 && canFortifyOrAirlift(prevAttackSource, id, state.turnIdx)) {
          state.selectedId = prevAttackSource;
          state.targetId = id;
        } else {
          state.selectedId = id;
          state.targetId = null;
        }
      }
      render();
    }
  }

  let prevAttackSource = null;

  function render() {
    // Keep track of owned source tile for two-tap attacks & fortify
    if (state.selectedId && state.owners[state.selectedId] === state.turnIdx) {
      prevAttackSource = state.selectedId;
    } else if (!state.selectedId) {
      prevAttackSource = null;
    }

    // Update tiles
    const validTargets = new Set();
    const airliftTargets = new Set();
    const claimTargets = new Set();
    const isHumanTurn = state.factions[state.turnIdx]?.ctrl === "human";
    if (!isHumanTurn) {
      // Tapping around during an AI turn only inspects tiles
    } else if (state.phase === "attack" && state.selectedId && state.owners[state.selectedId] === state.turnIdx && state.troops[state.selectedId] >= 2) {
      state.tById[state.selectedId].neighbors.forEach((nb) => {
        if (state.owners[nb] === undefined) {
          if (state.claimsThisTurn >= CLAIMS_PER_TURN) return;
          claimTargets.add(nb);
          validTargets.add(nb);
        } else if (state.owners[nb] !== state.turnIdx) {
          validTargets.add(nb);
        }
      });
    } else if (state.phase === "fortify" && state.selectedId && state.owners[state.selectedId] === state.turnIdx && state.troops[state.selectedId] >= 2) {
      state.map.territories.forEach((t) => {
        if (t.id !== state.selectedId && state.owners[t.id] === state.turnIdx && canFortifyOrAirlift(state.selectedId, t.id, state.turnIdx)) {
          validTargets.add(t.id);
          if (isAirliftPair(state.selectedId, t.id, state.turnIdx)) airliftTargets.add(t.id);
        }
      });
    }

    const fx = state.aiFx;
    const fxTiles = new Set(fx ? (fx.tiles || [fx.from, fx.to]) : []);
    renderFxArrow();

    document.querySelectorAll(".tile-poly").forEach((el) => {
      const id = el.dataset.id;
      const fi = state.owners[id];
      const isNeutral = fi === undefined;
      el.classList.toggle("is-neutral", isNeutral);
      if (isNeutral) {
        el.removeAttribute("fill");
      } else {
        el.setAttribute("fill", state.factions[fi].color);
      }
      el.classList.toggle("is-selected", id === state.selectedId || id === state.targetId);
      el.classList.toggle("is-fx", fxTiles.has(id));
      el.classList.toggle("is-claimable", claimTargets.has(id) && id !== state.targetId);
      el.classList.toggle("is-airlift", airliftTargets.has(id) && id !== state.targetId);
      el.classList.toggle("is-target", validTargets.has(id) && !claimTargets.has(id) && !airliftTargets.has(id) && id !== state.targetId);
      el.classList.toggle("is-dim", validTargets.size > 0 && id !== state.selectedId && id !== state.targetId && !validTargets.has(id));
    });

    document.querySelectorAll(".badge-group").forEach((g) => {
      const id = g.dataset.id;
      const fi = state.owners[id];
      const c = g.querySelector(".badge-circle");
      const txt = g.querySelector(".badge-count");
      const isNeutral = fi === undefined;
      c.classList.toggle("is-neutral", isNeutral);
      c.setAttribute("fill", isNeutral ? "var(--neutral-badge)" : state.factions[fi].color);
      txt.textContent = isNeutral ? "·" : (state.troops[id] ?? 0);
    });

    // Status ribbon
    const f = state.factions[state.turnIdx];
    if (f) {
      $("turn-swatch").style.background = f.color;
      $("turn-player").textContent = f.name + (f.ctrl === "ai" ? " (AI)" : "");
      $("phase-badge").textContent = state.phase.toUpperCase();
      $("stat-turn").textContent = `Turn ${state.turnNum}`;
      $("stat-reinforce").textContent = state.phase === "reinforce"
        ? `${state.reinforceLeft} to place`
        : `${getOwned(state.turnIdx).length} tiles`;
    }

    renderActionPanel();
    renderInspector();
    renderFactions();
    saveGame();
  }

  // ---------- Saved Game ----------
  const SAVED_FIELDS = [
    "playerCount", "openingMode", "factions", "owners", "troops", "turnIdx", "turnNum", "phase",
    "reinforceLeft", "selectedId", "targetId", "pendingMove", "capturedThisTurn", "claimsThisTurn",
    "setsTraded", "lastRoll", "log",
  ];

  function saveGame() {
    if (!state.map || state.phase === "setup" || state.phase === "gameover") return;
    const data = { v: 1 };
    SAVED_FIELDS.forEach((k) => { data[k] = state[k]; });
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ }
  }

  function clearSave() {
    try { localStorage.removeItem(SAVE_KEY); } catch { /* storage blocked */ }
  }

  function readSave() {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE_KEY));
      const ok = d && d.v === 1 && SAVED_FIELDS.every((k) => k in d) &&
        ["reinforce", "attack", "move", "fortify"].includes(d.phase) &&
        d.factions.length >= 2 && d.factions[d.turnIdx] &&
        Object.keys(d.troops).length === state.map.territories.length &&
        Object.keys(d.troops).every((id) => state.tById[id]);
      return ok ? d : null;
    } catch {
      return null;
    }
  }

  function resumeGame(data) {
    SAVED_FIELDS.forEach((k) => { state[k] = data[k]; });
    resetView();
    $("setup-modal").classList.add("hidden");
    $("btn-close-setup").classList.remove("hidden");
    if (state.phase === "move" && state.pendingMove) {
      $("move-slider").max = state.pendingMove.max;
      $("move-slider").value = state.pendingMove.max;
    }
    renderLog();
    renderSetupSlots();
    // An AI turn saved partway through carries on from the phase it had reached
    if (state.factions[state.turnIdx].ctrl === "ai") {
      state.aiTimer = setTimeout(playAiTurn, 450);
    }
  }

  function renderFxArrow() {
    const layer = $("layer-fx");
    layer.innerHTML = "";
    const fx = state.aiFx;
    if (!fx || !fx.from) return;
    const a = state.tById[fx.from];
    const b = state.tById[fx.to];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Stop short of the target's badge so its troop count stays readable
    const end = Math.max(0.5, 1 - 15 / len);
    const d = `M${a.x},${a.y}L${a.x + (b.x - a.x) * end},${a.y + (b.y - a.y) * end}`;
    ["fx-arrow-edge", "fx-arrow"].forEach((cls) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", d);
      p.setAttribute("class", `${cls} is-${fx.kind}`);
      p.setAttribute("marker-end", `url(#${cls}-head)`);
      layer.appendChild(p);
    });
  }

  function renderActionPanel() {
    const f = state.factions[state.turnIdx];
    const groups = ["reinforce-controls", "attack-controls", "move-controls", "fortify-controls", "ai-controls"];
    groups.forEach((id) => $(id).classList.add("hidden"));
    const isAi = f?.ctrl === "ai";
    const showRoll = Boolean(state.lastRoll) && (!isAi || state.aiFx?.kind === "attack");
    $("last-roll").classList.toggle("hidden", !showRoll);
    if (showRoll) {
      const r = state.lastRoll;
      $("last-roll").innerHTML =
        `<strong>${r.from} → ${r.to}:</strong> ` +
        r.atkDice.map((d) => `<span class="die die-atk">${d}</span>`).join("") +
        ` vs ` +
        r.defDice.map((d) => `<span class="die die-def">${d}</span>`).join("") +
        ` <span class="muted">(ATK −${r.atkLoss}, DEF −${r.defLoss})</span>`;
    }

    if (!f || state.phase === "setup") {
      $("action-title").textContent = "Ready to Deploy";
      $("action-prompt").textContent = "Start a campaign to begin.";
      $("action-counter").textContent = "";
      return;
    }

    if (f.ctrl === "ai" && state.phase !== "gameover") {
      $("action-title").textContent = `${f.name} (AI)`;
      $("action-prompt").textContent = state.aiFx ? state.aiFx.text : state.phase === "reinforce" ? "Planning its turn…" : "Turn finished.";
      $("action-counter").textContent = "";
      $("ai-controls").classList.remove("hidden");
      $("btn-skip-ai").classList.toggle("hidden", !hasLivingHuman());
      return;
    }

    if (state.phase === "reinforce") {
      $("action-title").textContent = "Reinforce";
      $("action-counter").textContent = `${state.reinforceLeft} left`;
      $("action-prompt").textContent = state.reinforceLeft > 0
        ? (f.losses?.length ? `Lost since your last turn: ${f.losses.join(", ")}. ` : "") +
          `Tap any ${f.name} territory to deploy troops.`
        : "All troops placed. Trade your card set for more, or keep it and attack.";
      $("reinforce-controls").classList.remove("hidden");
      const canTrade = Boolean(findCardSet(f.cards));
      $("btn-trade-cards").classList.toggle("hidden", !canTrade);
      $("btn-trade-cards").textContent = `Trade 3 Cards for +${nextTradeBonus()} Troops`;
      $("btn-skip-trade").classList.toggle("hidden", state.reinforceLeft > 0);
      const held = CARD_TYPES.map((t) => [t, f.cards.filter((c) => c === t).length]).filter(([, c]) => c);
      $("cards-in-hand").textContent = held.length
        ? `Your cards: ${held.map(([t, c]) => `${t} ×${c}`).join(", ")}`
        : "";
      return;
    }

    if (state.phase === "attack") {
      const targetIsUnclaimed = Boolean(state.targetId && state.owners[state.targetId] === undefined);
      $("action-title").textContent = targetIsUnclaimed ? "Expand" : "Attack / Expand";
      const claimsLeft = CLAIMS_PER_TURN - state.claimsThisTurn;
      const anyUnclaimed = state.map.territories.some((t) => state.owners[t.id] === undefined);
      $("action-counter").textContent = anyUnclaimed
        ? `${claimsLeft} claim${claimsLeft === 1 ? "" : "s"} left`
        : (state.capturedThisTurn ? "Card earned!" : "");
      $("attack-controls").classList.remove("hidden");
      const canAct = Boolean(
        state.selectedId && state.targetId &&
        state.owners[state.selectedId] === state.turnIdx &&
        state.owners[state.targetId] !== state.turnIdx &&
        state.troops[state.selectedId] >= 2 &&
        (!targetIsUnclaimed || claimsLeft > 0)
      );
      $("combat-preview").classList.toggle("hidden", !canAct);
      $("btn-roll").disabled = !canAct;
      $("btn-roll").textContent = targetIsUnclaimed ? "Claim Free" : "Roll Dice";
      $("btn-roll").classList.toggle("btn-claim", targetIsUnclaimed);
      $("btn-roll").classList.toggle("btn-primary", !targetIsUnclaimed);
      $("btn-blitz").classList.toggle("hidden", targetIsUnclaimed);
      $("btn-blitz").disabled = !canAct || targetIsUnclaimed;
      if (canAct) {
        const a = state.tById[state.selectedId];
        const b = state.tById[state.targetId];
        if (targetIsUnclaimed) {
          $("action-prompt").textContent = "Empty territory — claim immediately with no dice.";
          $("combat-preview").innerHTML =
            `<strong>${a.name}</strong> (${state.troops[a.id]}) → <strong>${b.name}</strong> (Unclaimed)`;
        } else {
          $("action-prompt").textContent = "Roll once or Auto-Blitz to capture.";
          $("combat-preview").innerHTML =
            `<strong>${a.name}</strong> (${state.troops[a.id]}) → <strong>${b.name}</strong> (${state.troops[b.id]})`;
        }
      } else {
        $("action-prompt").textContent = !anyUnclaimed
          ? "Tap one of your tiles (2+ troops), then tap an enemy (gold) neighbor."
          : claimsLeft > 0
            ? "Tap one of your tiles (2+ troops), then tap an unclaimed (green) or enemy (gold) neighbor."
            : `You've claimed ${CLAIMS_PER_TURN} tiles, the most allowed in one turn. You can still attack enemies.`;
      }
      return;
    }

    if (state.phase === "move" && state.pendingMove) {
      const m = state.pendingMove;
      $("action-title").textContent = "Advance Troops";
      $("action-counter").textContent = `${m.min}–${m.max}`;
      $("action-prompt").textContent = `Move troops into ${state.tById[m.to].name}.`;
      $("move-controls").classList.remove("hidden");
      const sl = $("move-slider");
      sl.min = m.min;
      sl.max = m.max;
      sl.value = Math.max(m.min, Math.min(m.max, Number(sl.value) || m.max));
      $("move-val").textContent = sl.value;
      return;
    }

    if (state.phase === "fortify") {
      const valid = Boolean(
        state.selectedId && state.targetId &&
        state.owners[state.selectedId] === state.turnIdx &&
        state.owners[state.targetId] === state.turnIdx &&
        state.troops[state.selectedId] >= 2 &&
        canFortifyOrAirlift(state.selectedId, state.targetId, state.turnIdx)
      );
      const isAir = valid && isAirliftPair(state.selectedId, state.targetId, state.turnIdx);
      $("action-title").textContent = isAir ? "✈ Airlift" : "Fortify";
      $("action-counter").textContent = "Optional";
      $("action-prompt").textContent = isAir
        ? "Move troops by air between any two owned airports."
        : "Tap a source tile (2+), then a connected tile or owned ✈ airport.";
      $("fortify-controls").classList.remove("hidden");
      $("btn-fortify-confirm").disabled = !valid;
      $("btn-fortify-confirm").textContent = isAir ? "Airlift" : "Fortify";
      const sl = $("fortify-slider");
      if (valid) {
        const max = state.troops[state.selectedId] - 1;
        sl.min = 1;
        sl.max = max;
        sl.value = Math.min(max, Math.max(1, Number(sl.value) || 1));
        $("fortify-val").textContent = sl.value;
      } else {
        sl.min = 1;
        sl.max = 1;
        sl.value = 1;
        $("fortify-val").textContent = "0";
      }
    }
  }

  function renderInspector() {
    const id = state.targetId || state.selectedId;
    const chip = $("map-chip");
    chip.classList.toggle("hidden", !id);
    if (id) {
      const fi = state.owners[id];
      chip.textContent = `${state.tById[id].name} · ` +
        (fi === undefined ? "Unclaimed" : `${state.factions[fi].name}, ${state.troops[id]}`);
    }
    if (!id || !state.tById[id]) {
      $("insp-name").textContent = "Select a territory";
      $("insp-badge").classList.add("hidden");
      $("insp-body").innerHTML = `<p class="muted small">Tap any tile on the map to inspect its owner, troops, region bonus, and borders.</p>`;
      return;
    }
    const t = state.tById[id];
    const r = state.rById[t.region];
    const owner = state.owners[id] !== undefined ? state.factions[state.owners[id]] : null;
    $("insp-name").textContent = t.name;
    const badge = $("insp-badge");
    if (t.govCore) {
      badge.textContent = `★ ${t.govLabel}`;
      badge.classList.remove("hidden");
    } else if (t.capital) {
      badge.textContent = `◆ ${t.capital}`;
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
    const features = [];
    if (t.govCore) features.push(`★ ${t.govLabel} `);
    if (t.capital) features.push(`◆ ${t.capital} (+2/turn)`);
    if (t.airport) features.push("✈ Airport Hub (airlift)");
    $("insp-body").innerHTML = `
      <dl class="insp-kv">
        <dt>Region</dt><dd>${r.name} (+${r.bonus})</dd>
        <dt>Owner</dt><dd>${owner ? `<span class="swatch" style="background:${owner.color};width:10px;height:10px;vertical-align:middle;margin-right:4px"></span>${owner.name}` : "Unclaimed"}</dd>
        <dt>Troops</dt><dd class="mono">${owner ? (state.troops[id] ?? 0) : "—"}</dd>
        ${features.length ? `<dt>Special</dt><dd class="small">${features.join(" · ")}</dd>` : ""}
        <dt>Borders</dt><dd class="small">${t.neighbors.map((n) => state.tById[n].short).join(", ")}</dd>
      </dl>
    `;
  }

  function renderFactions() {
    const ul = $("faction-list");
    ul.innerHTML = "";
    state.factions.forEach((f, fi) => {
      const tiles = getOwned(fi).length;
      const tr = getTotalTroops(fi);
      const regs = getOwnedRegions(fi).length;
      const li = document.createElement("li");
      li.className = "faction-item" + (fi === state.turnIdx ? " is-active" : "") + (f.eliminated ? " is-eliminated" : "");
      li.innerHTML = `
        <div class="faction-left">
          <span class="swatch" style="background:${f.color}"></span>
          <span class="faction-name">${f.name}${f.isGov ? " ★" : ""}</span>
        </div>
        <span class="faction-stats">${tiles}t · ${tr}⚔ · ${regs}r · ${f.cards.length}c</span>
      `;
      ul.appendChild(li);
    });
    const cur = state.factions[state.turnIdx];
    $("cards-held-summary").textContent = cur ? `Cards: ${cur.cards.length}` : "";
  }

  function renderRegionsModal() {
    const ul = $("region-list");
    ul.innerHTML = "";
    state.map.regions.forEach((r) => {
      const count = state.map.territories.filter((t) => t.region === r.id).length;
      const li = document.createElement("li");
      li.className = "region-item";
      li.innerHTML = `
        <div class="faction-left">
          <span class="swatch" style="background:${r.color}"></span>
          <strong>${r.name}</strong>
          <span class="muted small">(${count} tiles)</span>
        </div>
        <span class="region-bonus">+${r.bonus}</span>
      `;
      ul.appendChild(li);
    });
  }

  function logEvent(msg) {
    state.log.unshift(msg);
    state.log.length = Math.min(state.log.length, 50);
    renderLog();
  }

  function renderLog() {
    const ul = $("log-list");
    ul.innerHTML = "";
    state.log.forEach((msg) => {
      const li = document.createElement("li");
      li.textContent = msg;
      ul.appendChild(li);
    });
  }

  function showVictory(winner) {
    $("victory-title").textContent = `${winner.name} Wins!`;
    $("victory-desc").textContent = `Controlled all 60 territories across the United States in ${state.turnNum} turns.`;
    $("victory-modal").classList.remove("hidden");
  }

  // ---------- Wire Events ----------
  function initUI() {
    document.querySelectorAll("#player-count-btns button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.playerCount = Number(btn.dataset.n);
        renderSetupSlots();
      });
    });

    document.querySelectorAll("#opening-mode-btns button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.openingMode = btn.dataset.mode;
        renderSetupSlots();
      });
    });

    $("btn-start-game").addEventListener("click", () => {
      startNewGame();
      state.playerView = null;
      state.followAi = true;
      resetView();
    });
    $("btn-new").addEventListener("click", () => {
      renderSetupSlots();
      $("setup-modal").classList.remove("hidden");
    });
    $("btn-close-setup").addEventListener("click", () => $("setup-modal").classList.add("hidden"));
    $("btn-play-again").addEventListener("click", () => {
      $("victory-modal").classList.add("hidden");
      renderSetupSlots();
      $("setup-modal").classList.remove("hidden");
    });

    $("btn-rules").addEventListener("click", () => {
      $("rules-modal").classList.remove("hidden");
      location.hash = "#rules";
    });
    $("btn-close-rules").addEventListener("click", () => {
      $("rules-modal").classList.add("hidden");
      history.replaceState(null, "", "#game");
    });
    $("btn-regions").addEventListener("click", () => {
      $("regions-modal").classList.remove("hidden");
      location.hash = "#regions";
    });
    $("btn-close-regions").addEventListener("click", () => {
      $("regions-modal").classList.add("hidden");
      history.replaceState(null, "", "#game");
    });
    $("btn-clear-log").addEventListener("click", () => {
      state.log = [];
      renderLog();
      saveGame();
    });

    // Reinforce presets
    document.querySelectorAll("#place-presets button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.placePreset = btn.dataset.val === "all" ? "all" : Number(btn.dataset.val);
        document.querySelectorAll("#place-presets button").forEach((b) => b.classList.toggle("active", b === btn));
      });
    });

    $("btn-trade-cards").addEventListener("click", () => {
      tradeCards(state.turnIdx);
      render();
    });
    $("btn-skip-trade").addEventListener("click", () => {
      state.phase = "attack";
      state.selectedId = null;
      render();
    });

    // Attack / Claim Free button
    $("btn-roll").addEventListener("click", () => {
      if (!state.selectedId || !state.targetId) return;
      // Unclaimed territory: free claim with no dice!
      if (state.owners[state.targetId] === undefined) {
        if (state.claimsThisTurn >= CLAIMS_PER_TURN) return;
        state.claimsThisTurn += 1;
        state.owners[state.targetId] = state.turnIdx;
        state.troops[state.targetId] = 0;
        state.capturedThisTurn = true;
        logEvent(`${state.factions[state.turnIdx].name} claimed ${state.tById[state.targetId].name}!`);
        state.pendingMove = { from: state.selectedId, to: state.targetId, min: 1, max: state.troops[state.selectedId] - 1 };
        state.phase = "move";
        $("move-slider").value = state.pendingMove.max;
        render();
        return;
      }
      const res = resolveRoll(state.selectedId, state.targetId);
      if (state.phase === "gameover") return;
      if (res && res.conquered) {
        state.pendingMove = { from: state.selectedId, to: state.targetId, min: res.minMove, max: state.troops[state.selectedId] - 1 };
        state.phase = "move";
        $("move-slider").value = state.pendingMove.max;
      } else if (state.troops[state.selectedId] < 2) {
        state.targetId = null;
      }
      render();
    });

    $("btn-blitz").addEventListener("click", () => {
      if (!state.selectedId || !state.targetId) return;
      while (state.troops[state.selectedId] >= 2 && state.owners[state.targetId] !== state.turnIdx) {
        const res = resolveRoll(state.selectedId, state.targetId);
        if (state.phase === "gameover") return;
        if (res && res.conquered) {
          state.pendingMove = { from: state.selectedId, to: state.targetId, min: res.minMove, max: state.troops[state.selectedId] - 1 };
          state.phase = "move";
          $("move-slider").value = state.pendingMove.max;
          break;
        }
      }
      if (state.phase !== "move" && state.troops[state.selectedId] < 2) state.targetId = null;
      render();
    });

    $("btn-end-attack").addEventListener("click", () => {
      state.phase = "fortify";
      state.selectedId = null;
      state.targetId = null;
      render();
    });

    // Move slider after capture
    $("move-slider").addEventListener("input", () => { $("move-val").textContent = $("move-slider").value; });
    $("btn-move-min").addEventListener("click", () => {
      if (!state.pendingMove) return;
      $("move-slider").value = state.pendingMove.min;
      $("move-val").textContent = state.pendingMove.min;
    });
    $("btn-move-half").addEventListener("click", () => {
      if (!state.pendingMove) return;
      const v = Math.max(state.pendingMove.min, Math.floor((state.pendingMove.min + state.pendingMove.max) / 2));
      $("move-slider").value = v;
      $("move-val").textContent = v;
    });
    $("btn-move-max").addEventListener("click", () => {
      if (!state.pendingMove) return;
      $("move-slider").value = state.pendingMove.max;
      $("move-val").textContent = state.pendingMove.max;
    });
    $("btn-move-confirm").addEventListener("click", () => {
      if (!state.pendingMove) return;
      const amt = Number($("move-slider").value);
      state.troops[state.pendingMove.from] -= amt;
      state.troops[state.pendingMove.to] += amt;
      state.selectedId = state.pendingMove.to;
      state.targetId = null;
      state.pendingMove = null;
      state.phase = "attack";
      render();
    });

    // Fortify
    $("fortify-slider").addEventListener("input", () => { $("fortify-val").textContent = $("fortify-slider").value; });
    $("btn-fortify-confirm").addEventListener("click", () => {
      if (!state.selectedId || !state.targetId) return;
      const amt = Number($("fortify-slider").value);
      const isAir = isAirliftPair(state.selectedId, state.targetId, state.turnIdx);
      state.troops[state.selectedId] -= amt;
      state.troops[state.targetId] += amt;
      const verb = isAir ? "airlifted" : "fortified";
      logEvent(`${state.factions[state.turnIdx].name} ${verb} ${amt} troop(s): ${state.tById[state.selectedId].short} → ${state.tById[state.targetId].short}.`);
      endTurn();
    });
    $("btn-end-turn").addEventListener("click", endTurn);

    // AI playback
    const showSpeed = () => document.querySelectorAll("#ai-speed button").forEach((b) => {
      b.classList.toggle("active", b.dataset.speed === state.aiSpeed);
    });
    const savedSpeed = localStorage.getItem("ucwr-ai-speed");
    if (savedSpeed in AI_SPEEDS) state.aiSpeed = savedSpeed;
    showSpeed();
    document.querySelectorAll("#ai-speed button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.aiSpeed = btn.dataset.speed;
        localStorage.setItem("ucwr-ai-speed", state.aiSpeed);
        showSpeed();
        // Move on now instead of waiting out the old pause
        if (state.aiStep) {
          clearTimeout(state.aiTimer);
          state.aiStep();
        }
      });
    });
    $("btn-skip-ai").addEventListener("click", skipToHumanTurn);
  }

  async function boot() {
    initTheme();
    initMapControls();
    initUI();
    await loadMap();
    const saved = readSave();
    if (saved) resumeGame(saved);
    else {
      renderSetupSlots();
      resetView();
    }
    if (location.hash === "#rules") $("rules-modal").classList.remove("hidden");
    if (location.hash === "#regions") $("regions-modal").classList.remove("hidden");
    render();
  }

  boot().catch((err) => {
    console.error(err);
    $("action-title").textContent = "Map Load Error";
    $("action-prompt").textContent = "Serve this folder with `python -m http.server` instead of opening index.html directly.";
  });
})();
