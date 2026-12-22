#!/usr/bin/env node
// Plays AI-only games with the real rules in js/app.js and prints each faction's win rate.
//
//   node tools/simulate.js [gamesPerSetup] [balance.json]
//
// balance.json is optional and holds trial settings in the same shape as BALANCE in js/app.js,
// plus optional region bonuses: {"regions": {"PC": 3}}.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Worker, isMainThread, workerData, parentPort } = require("worker_threads");

const ROOT = path.join(__dirname, "..");
const TURN_CAP = 300;

function loadGame() {
  let src = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8").replace(/\r\n/g, "\n");
  const swap = (from, to) => {
    if (!src.includes(from)) throw new Error(`simulate.js is out of date: "${from}" not found in app.js`);
    src = src.replace(from, to);
  };
  swap("\n  boot().catch(", "\n  globalThis.GAME = { state, BALANCE, FACTION_PRESETS, startNewGame, runAiTurn, endTurn };\n  (() => new Promise(() => {}))().catch(");
  swap("function render() {", "function render() { return;");
  swap("function logEvent(msg) {", "function logEvent(msg) { return;");
  const fakeEl = () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {} });
  let n = 4;
  globalThis.document = {
    getElementById: fakeEl,
    querySelectorAll: (s) => Array.from({ length: n }, () => ({ value: s.includes("select") ? "ai" : "x" })),
  };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.setTimeout = () => 0;
  (0, eval)(src);
  const { state } = GAME;
  state.map = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "map.json"), "utf8"));
  state.map.territories.forEach((t) => { state.tById[t.id] = t; });
  state.map.regions.forEach((r) => { state.rById[r.id] = r; });
  return { setCount: (c) => { n = c; state.playerCount = c; } };
}

if (!isMainThread) {
  const { mode, n, games, balance } = workerData;
  const { setCount } = loadGame();
  const { state, BALANCE, FACTION_PRESETS, startNewGame, runAiTurn, endTurn } = GAME;
  if (balance) {
    Object.assign(BALANCE.frontier, balance.frontier);
    Object.assign(BALANCE.full, balance.full);
    Object.entries(balance.regions || {}).forEach(([id, bonus]) => { state.rById[id].bonus = bonus; });
  }
  setCount(n);
  state.openingMode = mode;
  const wins = Array(n).fill(0);
  const turns = [];
  const filled = [];
  for (let g = 0; g < games; g++) {
    startNewGame();
    let full = 0;
    while (state.phase !== "gameover" && state.turnNum <= TURN_CAP) {
      runAiTurn();
      if (state.phase === "gameover") break;
      if (!full && state.map.territories.every((t) => state.owners[t.id] !== undefined)) full = state.turnNum;
      endTurn();
    }
    if (full) filled.push(full);
    if (state.phase === "gameover") {
      wins[state.factions.findIndex((f) => !f.eliminated)] += 1;
      turns.push(state.turnNum);
    }
  }
  parentPort.postMessage({ mode, n, wins, turns, filled, names: FACTION_PRESETS.slice(0, n).map((f) => f.name) });
} else {
  const games = Number(process.argv[2]) || 2000;
  const balance = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], "utf8")) : null;
  const jobs = [];
  const CHUNKS = 4;
  for (const mode of ["frontier", "full"]) {
    for (const n of [2, 3, 4, 5, 6]) {
      for (let c = 0; c < CHUNKS; c++) jobs.push({ mode, n, games: Math.ceil(games / CHUNKS), balance });
    }
  }
  const totals = {};
  const next = () => {
    const job = jobs.shift();
    if (!job) return;
    const w = new Worker(__filename, { workerData: job });
    w.on("error", (err) => { throw err; });
    w.on("message", (r) => {
      const t = (totals[`${r.mode} ${r.n}`] ??= { names: r.names, wins: r.wins.map(() => 0), turns: [], filled: [] });
      r.wins.forEach((x, i) => { t.wins[i] += x; });
      t.turns.push(...r.turns);
      t.filled.push(...r.filled);
    });
    w.on("exit", next);
  };
  for (let i = 0; i < Math.max(1, Math.floor(os.cpus().length / 2)); i++) next();
  process.on("exit", () => {
    const played = Math.ceil(games / CHUNKS) * CHUNKS;
    const at = (a, q) => a.sort((x, y) => x - y)[Math.floor(a.length * q)];
    for (const mode of ["frontier", "full"]) {
      for (const n of [2, 3, 4, 5, 6]) {
        const t = totals[`${mode} ${n}`];
        console.log(
          `${mode} ${n}: ${t.names.map((x, i) => `${x} ${((100 * t.wins[i]) / played).toFixed(1)}%`).join(", ")}` +
          ` | turns: median ${at(t.turns, 0.5)}, 90th pct ${at(t.turns, 0.9)}; map full by turn ${at(t.filled, 0.5)}; unfinished ${played - t.turns.length}`
        );
      }
    }
  });
}
