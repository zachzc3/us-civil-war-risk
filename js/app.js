(() => {
  "use strict";

  const FACTION_PRESETS = [
    { id: "gov", name: "Federal Government", color: "#1d4e89", ctrl: "human", isGov: true },
    { id: "f1", name: "Heartland Coalition", color: "#b23a3a", ctrl: "ai" },
    { id: "f2", name: "Pacific Republic", color: "#2d7d63", ctrl: "ai" },
    { id: "f3", name: "Lone Star Alliance", color: "#c47427", ctrl: "ai" },
    { id: "f4", name: "Northern Union", color: "#6c4b9e", ctrl: "ai" },
    { id: "f5", name: "Southern Compact", color: "#8c5243", ctrl: "ai" },
  ];

  const CARD_TYPES = ["Infantry", "Armor", "Air"];
  const TRADE_VALUES = [4, 6, 8, 10, 12, 15];
  const REBEL_CAPITALS = ["TX_C", "CA_S", "IL_CHI", "NYC", "WA_W"];
  const CAPITAL_BONUS = 2;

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
    setsTraded: 0,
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

    // Bridge/corridor dashed lines for special non-touching links
    const bridges = [["MI_U", "MI_L"]];
    bridges.forEach(([a, b]) => {
      const ta = state.tById[a];
      const tb = state.tById[b];
      if (!ta || !tb) return;
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", ta.x);
      line.setAttribute("y1", ta.y);
      line.setAttribute("x2", tb.x);
      line.setAttribute("y2", tb.y);
      line.setAttribute("class", "bridge-link");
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

  function applyViewport() {
    const tx = state.panX;
    const ty = state.panY;
    const z = state.zoom;
    const cx = 500;
    const cy = 310;
    $("map-viewport").setAttribute(
      "transform",
      `translate(${cx + tx},${cy + ty}) scale(${z}) translate(${-cx},${-cy})`
    );
  }

  function initMapControls() {
    $("zoom-in").addEventListener("click", () => {
      state.zoom = Math.min(2.6, +(state.zoom + 0.3).toFixed(2));
      applyViewport();
    });
    $("zoom-out").addEventListener("click", () => {
      state.zoom = Math.max(1, +(state.zoom - 0.3).toFixed(2));
      if (state.zoom === 1) { state.panX = 0; state.panY = 0; }
      applyViewport();
    });
    $("zoom-reset").addEventListener("click", () => {
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      applyViewport();
    });

    // Drag to pan when zoomed in
    let dragging = false;
    let startX = 0;
    let startY = 0;
    const svg = $("map-svg");
    svg.addEventListener("pointerdown", (e) => {
      if (state.zoom <= 1) return;
      dragging = true;
      startX = e.clientX - state.panX;
      startY = e.clientY - state.panY;
    });
    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      state.panX = Math.max(-420, Math.min(420, e.clientX - startX));
      state.panY = Math.max(-260, Math.min(260, e.clientY - startY));
      applyViewport();
    });
    window.addEventListener("pointerup", () => { dragging = false; });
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
      const govTroops = n === 2 ? 5 : 4;
      $("gov-summary").innerHTML =
        `<strong>Empty Frontier (${n} factions):</strong> ` +
        `Federal Government starts with its <strong>6 fixed core sites</strong> (${govTroops} troops each). ` +
        `Each Rebel faction starts with <strong>1 Capital stronghold</strong> (5 troops). ` +
        `All other tiles start <strong>unclaimed</strong> — march in to claim free!`;
    } else {
      $("gov-summary").innerHTML =
        `<strong>Classic Full Map (${n} factions):</strong> ` +
        `Federal Government starts with <strong>${govShare + (rem > 0 ? 1 : 0)} territories</strong> ` +
        `(always including <em>D.C./NoVA, Virginia, Maryland, West Point, Colorado/NORAD, and Cape Canaveral</em>, each with <strong>+2 bonus garrison</strong>).`;
    }

    const container = $("setup-slots");
    container.innerHTML = "";
    for (let i = 0; i < n; i++) {
      const p = FACTION_PRESETS[i];
      const homeLabel = state.openingMode === "frontier" && i > 0
        ? ` · ${state.tById[REBEL_CAPITALS[i - 1]]?.short || ""}`
        : "";
      const row = document.createElement("div");
      row.className = "slot-row";
      row.innerHTML = `
        <span class="swatch" style="background:${p.color}"></span>
        <input type="text" data-idx="${i}" value="${p.name}" maxlength="26" ${i === 0 ? "aria-label='Government name'" : ""} title="${p.name}${homeLabel}" />
        <select data-idx="${i}" aria-label="Control type for ${p.name}">
          <option value="human" ${p.ctrl === "human" ? "selected" : ""}>Human</option>
          <option value="ai" ${p.ctrl === "ai" ? "selected" : ""}>AI</option>
        </select>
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
      const govTroops = n === 2 ? 5 : 4;
      govCores.forEach((id) => {
        state.owners[id] = 0;
        state.troops[id] = govTroops;
      });
      for (let i = 1; i < n; i++) {
        const capId = REBEL_CAPITALS[i - 1];
        if (capId && state.owners[capId] === undefined) {
          state.owners[capId] = i;
          state.troops[capId] = 5;
        }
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
      logEvent(`Empty Frontier started (${n} factions): Gov holds 6 core sites, Rebels hold Capital strongholds, ${unclaimed} tiles unclaimed.`);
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
      for (let k = 0; k < bonusPool; k++) {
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
    state.lastRoll = null;

    logEvent(`— Turn ${state.turnNum}: ${f.name} (+${r.total}: ${r.base} base, +${r.capBonus} capitals, +${r.regBonus} regions).`);
    render();

    if (f.ctrl === "ai") {
      state.aiTimer = setTimeout(runAiTurn, 520);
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
    const prevIdx = state.turnIdx;
    do {
      state.turnIdx = (state.turnIdx + 1) % state.factions.length;
    } while (state.factions[state.turnIdx].eliminated);
    if (state.turnIdx <= prevIdx) state.turnNum += 1;
    beginTurn();
  }

  // ---------- AI ----------
  function runAiTurn() {
    if (state.phase === "gameover") return;
    const fi = state.turnIdx;
    const f = state.factions[fi];

    // 1. Trade cards if possible
    while (findCardSet(f.cards)) {
      tradeCards(fi);
    }

    // 2. Reinforce border tiles (favor Gov core sites & weakest borders)
    const owned = getOwned(fi);
    const borders = owned.filter((id) => state.tById[id].neighbors.some((nb) => state.owners[nb] !== fi));
    const pool = borders.length ? borders : owned;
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

    // 3. Expand into unclaimed tiles first, then attack favorable enemy targets
    state.phase = "attack";
    let actions = 0;
    while (actions < 14 && state.phase !== "gameover") {
      // Priority A: free-claim adjacent unclaimed tiles (preferring Capitals & Airports)
      let bestClaim = null;
      for (const fromId of getOwned(fi)) {
        if (state.troops[fromId] < 2) continue;
        for (const toId of state.tById[fromId].neighbors) {
          if (state.owners[toId] !== undefined) continue;
          const t = state.tById[toId];
          const score = (t.capital ? 10 : 0) + (t.airport ? 6 : 0) + state.troops[fromId] * 0.1;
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
        logEvent(`${f.name} claimed ${state.tById[bestClaim.toId].name} (${moveAmt} troops).`);
        continue;
      }

      // Priority B: attack favorable enemy targets
      let best = null;
      for (const fromId of getOwned(fi)) {
        if (state.troops[fromId] < 3) continue;
        for (const toId of state.tById[fromId].neighbors) {
          if (state.owners[toId] === undefined || state.owners[toId] === fi) continue;
          const diff = state.troops[fromId] - state.troops[toId];
          if (diff >= 2 && (!best || diff > best.diff)) {
            best = { fromId, toId, diff };
          }
        }
      }
      if (!best) break;
      actions += 1;
      let res = null;
      while (state.troops[best.fromId] >= 2 && state.owners[best.toId] !== fi) {
        res = resolveRoll(best.fromId, best.toId);
        if (state.phase === "gameover") return;
        if (res.conquered) {
          const moveAmt = Math.max(res.minMove, Math.floor((state.troops[best.fromId] - 1) * 0.7));
          state.troops[best.fromId] -= moveAmt;
          state.troops[best.toId] += moveAmt;
          break;
        }
        if (state.troops[best.fromId] <= state.troops[best.toId]) break;
      }
    }

    // 4. Simple fortify/airlift from safest interior tile to an active border
    const myOwned = getOwned(fi);
    const interior = myOwned
      .filter((id) => state.troops[id] > 2 && state.tById[id].neighbors.every((nb) => state.owners[nb] === fi))
      .sort((a, b) => state.troops[b] - state.troops[a]);
    const myBorders = myOwned
      .filter((id) => state.tById[id].neighbors.some((nb) => state.owners[nb] !== fi));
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
      }
    }

    render();
    state.aiTimer = setTimeout(endTurn, 420);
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
        if (f.cards.length >= 5) {
          tradeCards(state.turnIdx);
        }
        const amt = state.placePreset === "all"
          ? state.reinforceLeft
          : Math.min(state.placePreset, state.reinforceLeft);
        state.troops[id] += amt;
        state.reinforceLeft -= amt;
        if (state.reinforceLeft === 0) {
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
    if (state.phase === "attack" && state.selectedId && state.owners[state.selectedId] === state.turnIdx && state.troops[state.selectedId] >= 2) {
      state.tById[state.selectedId].neighbors.forEach((nb) => {
        if (state.owners[nb] === undefined) {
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
  }

  function renderActionPanel() {
    const f = state.factions[state.turnIdx];
    const groups = ["reinforce-controls", "attack-controls", "move-controls", "fortify-controls", "ai-controls"];
    groups.forEach((id) => $(id).classList.add("hidden"));
    $("last-roll").classList.toggle("hidden", !state.lastRoll);
    if (state.lastRoll) {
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
      $("action-prompt").textContent = "Calculating moves across the US theater…";
      $("action-counter").textContent = "";
      $("ai-controls").classList.remove("hidden");
      return;
    }

    if (state.phase === "reinforce") {
      $("action-title").textContent = "Reinforce";
      $("action-counter").textContent = `${state.reinforceLeft} left`;
      $("action-prompt").textContent = `Tap any ${f.name} territory to deploy troops.`;
      $("reinforce-controls").classList.remove("hidden");
      const canTrade = Boolean(findCardSet(f.cards));
      $("btn-trade-cards").classList.toggle("hidden", !canTrade);
      $("card-count").textContent = f.cards.length;
      return;
    }

    if (state.phase === "attack") {
      const targetIsUnclaimed = Boolean(state.targetId && state.owners[state.targetId] === undefined);
      $("action-title").textContent = targetIsUnclaimed ? "Expand" : "Attack / Expand";
      $("action-counter").textContent = state.capturedThisTurn ? "Card earned!" : "";
      $("attack-controls").classList.remove("hidden");
      const canAct = Boolean(
        state.selectedId && state.targetId &&
        state.owners[state.selectedId] === state.turnIdx &&
        state.owners[state.targetId] !== state.turnIdx &&
        state.troops[state.selectedId] >= 2
      );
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
        $("action-prompt").textContent = "Tap one of your tiles (2+ troops), then tap an unclaimed (green) or enemy (gold) neighbor.";
        $("combat-preview").textContent = "No target selected.";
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
    if (t.govCore) features.push(`★ ${t.govLabel} (+2 start)`);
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
    const ul = $("log-list");
    const li = document.createElement("li");
    li.textContent = msg;
    ul.prepend(li);
    while (ul.children.length > 50) ul.lastElementChild.remove();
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

    $("btn-start-game").addEventListener("click", startNewGame);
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
    $("btn-clear-log").addEventListener("click", () => { $("log-list").innerHTML = ""; });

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

    // Attack / Claim Free button
    $("btn-roll").addEventListener("click", () => {
      if (!state.selectedId || !state.targetId) return;
      // Unclaimed territory: free claim with no dice!
      if (state.owners[state.targetId] === undefined) {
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
  }

  async function boot() {
    initTheme();
    initMapControls();
    initUI();
    renderSetupSlots();
    await loadMap();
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
