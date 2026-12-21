import {
  CloudPulseEngine,
  CATCH_Y,
  BASE_WINDOW,
  LANES,
  CLUTCH_DECIDE_SECONDS,
  autopilotLane,
  mergeLeaderboard,
  mulberry32,
  formatSeedCode,
  parseSeedInput,
  summarizeBoothTelemetry,
  buildTelemetryCsv,
} from "./engine.js";
import { SoundSynth } from "./audio.js";

const STORAGE_KEY = "cloudpulse60_leaderboard_v1";
const SETTINGS_KEY = "cloudpulse60_operator_v1";
const TELEMETRY_KEY = "cloudpulse60_telemetry_v1";
const ATTRACT_AFTER_MS = 60000;

const COLORS = {
  pulse: "#00aeef",
  surge: "#f5c542",
  glitch: "#fe315d",
  risk: "#ff8a3d",
  lane: "rgba(33, 52, 84, 0.7)",
  muted: "rgba(142, 165, 198, 0.8)",
  ink: "#ecf4ff",
};

// Duel: P1 on the left half, P2 on the right half. Solo accepts every key set.
const KEYMAP = {
  a: [0, 0], s: [0, 1], d: [0, 2],
  j: [1, 0], k: [1, 1], l: [1, 2],
  arrowleft: [1, 0], arrowdown: [1, 1], arrowright: [1, 2],
};

const $ = (id) => document.getElementById(id);
const canvas = $("game-canvas");
const ctx = canvas.getContext("2d");
const hudEl = $("hud");
const laneBar = $("lane-bar");
const overlayStart = $("overlay-start");
const overlayUpgrade = $("overlay-upgrade");
const overlayGameOver = $("overlay-gameover");
const upgradeChoicesEl = $("upgrade-choices");
const upgradeListEl = $("upgrade-list");
const leaderboardEl = $("leaderboard");
const demoBadge = $("demo-badge");
const operatorPanel = $("operator-panel");
const opDuration = $("op-duration");
const playerNameInput = $("player-name");
const nameRow = $("name-row");
const btnSaveScore = $("btn-save-score");
const btnCopyCard = $("btn-copy-card");
const btnDownloadCard = $("btn-download-card");
const btnCopyChallenge = $("btn-copy-challenge");
const btnMute = $("btn-mute");
const challengeBanner = $("challenge-banner");
const opTelemetryEl = $("op-telemetry");

const sound = new SoundSynth();
const settings = loadSettings();

let mode = "solo"; // solo | duel
let players = [];  // [{ engine, label }]
let attract = null; // { engine, rng } while the booth is idle
let particles = [];
let popups = [];
let lastResult = null;
let currentSeed = 0;
let pendingChallengeSeed = null;
let shakeTime = 0;
let scoreSaved = false;
let lastInputAt = performance.now();

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function loadSettings() {
  const s = loadJson(SETTINGS_KEY, {});
  return { duration: [45, 60, 90].includes(s.duration) ? s.duration : 60 };
}

const loadLeaderboard = () => loadJson(STORAGE_KEY, []);
const loadTelemetry = () => loadJson(TELEMETRY_KEY, []);

function renderTelemetrySummary() {
  if (!opTelemetryEl) return;
  const s = summarizeBoothTelemetry(loadTelemetry());
  opTelemetryEl.textContent = `Runs: ${s.totalRuns} (${s.soloRuns} solo · ${s.duelRuns} duel) | Players: ${s.totalPlayers} | Avg: ${s.avgScore.toLocaleString()} | Top: ${s.topScore.toLocaleString()}`;
}

function recordBoothRun(runMode, seedCode, summaries) {
  const best = summaries.reduce((a, b) => (b.score > a.score ? b : a));
  const runs = loadTelemetry();
  runs.push({
    ts: new Date().toISOString(),
    mode: runMode,
    duration: settings.duration,
    seedCode,
    bestScore: best.score,
    rank: best.rank,
    maxCombo: Math.max(...summaries.map((s) => s.maxCombo)),
    accuracyPct: best.accuracyPct,
    clutchWins: summaries.reduce((acc, s) => acc + (s.clutchWins || 0), 0),
  });
  saveJson(TELEMETRY_KEY, runs.slice(-500));
  renderTelemetrySummary();
}

function initChallengeFromUrl() {
  try {
    const search = window.location?.search || "";
    if (!search || typeof URLSearchParams === "undefined") return;
    const params = new URLSearchParams(search);
    const parsed = parseSeedInput(params.get("seed") || "");
    if (parsed !== null) {
      pendingChallengeSeed = parsed;
      const m = params.get("mode") === "duel" ? "duel" : "solo";
      if (challengeBanner) {
        challengeBanner.textContent = `Challenge seed ${formatSeedCode(parsed)} (${m === "duel" ? "Duel" : "Solo"}) — exact same pulse pattern`;
        challengeBanner.hidden = false;
      }
    }
  } catch {}
}

function renderLeaderboard() {
  const rows = loadLeaderboard();
  leaderboardEl.innerHTML = "";
  if (!rows.length) {
    const li = document.createElement("li");
    li.className = "lb-item";
    li.innerHTML = "<span>No booth runs yet</span><strong>--</strong>";
    leaderboardEl.appendChild(li);
    return;
  }
  rows.forEach((row, idx) => {
    const li = document.createElement("li");
    li.className = "lb-item";
    const left = document.createElement("span");
    left.textContent = `#${idx + 1} ${row.name} (${row.rank})`;
    const right = document.createElement("strong");
    right.textContent = row.score.toLocaleString();
    li.append(left, right);
    leaderboardEl.appendChild(li);
  });
}

function renderUpgradeList() {
  upgradeListEl.innerHTML = "";
  const engine = players[0]?.engine;
  const names = mode === "solo" && engine ? engine.activeUpgrades : [];
  const items = names.length ? names : [mode === "duel" ? "Off in Duel — pure head-to-head." : "None yet — every 15 s."];
  for (const name of items) {
    const li = document.createElement("li");
    li.textContent = name;
    upgradeListEl.appendChild(li);
  }
}

// ---------- HUD and lane pads (rebuilt per mode) ----------

function buildHud() {
  hudEl.innerHTML = "";
  const card = (label, id, cls = "") => {
    const d = document.createElement("div");
    d.className = "hud-card";
    d.innerHTML = `<span class="hud-label">${label}</span><span id="${id}" class="hud-val ${cls}">0</span>`;
    hudEl.appendChild(d);
  };
  if (mode === "solo") {
    card("Score", "hud-score-0", "cyan");
    card("Time", "hud-time");
    card("Combo", "hud-combo-0", "gold");
    card("Multiplier", "hud-mult-0", "ok");
    card("Shields", "hud-shields-0");
  } else {
    card("P1 score", "hud-score-0", "cyan");
    card("P1 shields", "hud-shields-0");
    card("Time", "hud-time");
    card("P2 shields", "hud-shields-1");
    card("P2 score", "hud-score-1", "cyan");
  }
}

function buildLaneBar() {
  laneBar.innerHTML = "";
  laneBar.className = `lane-bar ${mode}`;
  const keys = mode === "solo" ? [["A", "J"], ["S", "K"], ["D", "L"]] : null;
  players.forEach((_, p) => {
    for (let lane = 0; lane < LANES; lane++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lane-btn";
      const label = mode === "solo"
        ? `Lane ${lane + 1} <kbd>${keys[lane][0]} / ${keys[lane][1]}</kbd>`
        : `P${p + 1} · ${lane + 1} <kbd>${p === 0 ? "ASD"[lane] : "JKL"[lane]}</kbd>`;
      btn.innerHTML = label;
      btn.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        press(p, lane);
      });
      laneBar.appendChild(btn);
    }
  });
}

function setText(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function syncHud() {
  if (!players.length) return;
  const t = Math.max(...players.map((pl) => pl.engine.timeLeft));
  setText("hud-time", `${t.toFixed(1)}s`);
  players.forEach(({ engine }, p) => {
    setText(`hud-score-${p}`, Math.round(engine.score).toLocaleString());
    setText(`hud-shields-${p}`, `${engine.shields} / ${engine.maxShields}`);
    setText(`hud-combo-${p}`, String(engine.combo));
    setText(`hud-mult-${p}`, `${engine.getMultiplier().toFixed(2)}x`);
  });
}

// ---------- Round flow ----------

function startRound(nextMode) {
  stopAttract();
  mode = nextMode;
  const seed = pendingChallengeSeed !== null
    ? pendingChallengeSeed
    : ((Date.now() ^ (Math.random() * 1e9)) >>> 0);
  pendingChallengeSeed = null;
  if (challengeBanner) challengeBanner.hidden = true;
  currentSeed = seed;
  const count = mode === "duel" ? 2 : 1;
  players = Array.from({ length: count }, (_, p) => ({
    label: mode === "duel" ? `P${p + 1}` : "You",
    engine: new CloudPulseEngine(mulberry32(seed), {
      duration: settings.duration,
      upgrades: mode === "solo",
    }),
  }));
  players.forEach((pl) => pl.engine.start());
  particles = [];
  popups = [];
  lastResult = null;
  scoreSaved = false;
  btnSaveScore.disabled = false;
  btnSaveScore.textContent = "Save";
  overlayStart.hidden = true;
  overlayUpgrade.hidden = true;
  overlayGameOver.hidden = true;
  sound.ensure();
  buildHud();
  buildLaneBar();
  renderUpgradeList();
  syncHud();
  canvas.focus({ preventScroll: true });
}

function roundActive() {
  return players.length > 0 && players.some((pl) => pl.engine.state !== "gameover" && pl.engine.state !== "idle");
}

function press(p, lane) {
  lastInputAt = performance.now();
  if (attract) {
    stopAttract();
    return;
  }
  const pl = players[p];
  if (!pl) return;
  const btn = laneBar.children[p * LANES + lane];
  if (btn) {
    btn.classList.add("pressed");
    setTimeout(() => btn.classList.remove("pressed"), 110);
  }
  pl.engine.triggerLane(lane);
  processEvents();
  syncHud();
}

function showUpgradeOverlay(choices) {
  upgradeChoicesEl.innerHTML = "";
  choices.forEach((c, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "upgrade-card";
    btn.innerHTML = `<b>[${idx + 1}] ${c.name}</b><span>${c.desc}</span>`;
    btn.addEventListener("click", () => selectUpgrade(idx));
    upgradeChoicesEl.appendChild(btn);
  });
  overlayUpgrade.hidden = false;
}

function selectUpgrade(idx) {
  const engine = players[0]?.engine;
  if (engine && engine.chooseUpgrade(idx)) {
    sound.playUpgrade();
    overlayUpgrade.hidden = true;
    renderUpgradeList();
    syncHud();
    canvas.focus({ preventScroll: true });
  }
}

function finishRound() {
  const summaries = players.map((pl) => pl.engine.getSummary());
  const seedCode = formatSeedCode(currentSeed);
  lastResult = { mode, summaries, seed: currentSeed, seedCode };
  recordBoothRun(mode, seedCode, summaries);
  const top = summaries[0];
  if (mode === "solo") {
    $("go-rank").textContent = top.rank;
    $("go-title").textContent = top.rankTitle;
    $("go-sub").textContent = top.clutchWins
      ? `Clutch Calls won: ${top.clutchWins}. Save your tag to the booth board.`
      : "Round complete. Save your tag to the booth board.";
    nameRow.hidden = false;
  } else {
    const [a, b] = summaries;
    const winner = a.score === b.score ? null : (a.score > b.score ? "P1" : "P2");
    $("go-rank").textContent = winner || "=";
    $("go-title").textContent = winner ? `${winner} takes the duel` : "Dead heat";
    $("go-sub").textContent = `P1 ${a.score.toLocaleString()} · P2 ${b.score.toLocaleString()} — same pulse pattern, pure reflex.`;
    nameRow.hidden = false;
  }
  $("go-score").textContent = Math.max(...summaries.map((s) => s.score)).toLocaleString();
  $("go-combo").textContent = String(Math.max(...summaries.map((s) => s.maxCombo)));
  $("go-acc").textContent = `${Math.max(...summaries.map((s) => s.accuracyPct))}%`;
  const goSeed = $("go-seed");
  if (goSeed) goSeed.textContent = `Pattern seed: ${seedCode}`;
  overlayUpgrade.hidden = true;
  overlayGameOver.hidden = false;
  sound.playGameOver();
  lastInputAt = performance.now();
}

function laneCenter(p, lane, w) {
  const half = w / players.length;
  return p * half + ((lane + 0.5) / LANES) * half;
}

function spawnBurst(p, lane, yNorm, color, label) {
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 460;
  const x = laneCenter(p, lane, w);
  const y = yNorm * h;
  for (let i = 0; i < 12; i++) {
    const angle = (Math.PI * 2 * i) / 12 + Math.random() * 0.3;
    const spd = 70 + Math.random() * 130;
    particles.push({ x, y, vx: Math.cos(angle) * spd, vy: Math.sin(angle) * spd, life: 0.4, maxLife: 0.4, color, size: 2.5 + Math.random() * 2 });
  }
  if (label) popups.push({ x, y: y - 14, text: label, color, life: 0.65, maxLife: 0.65 });
}

function processEvents() {
  players.forEach(({ engine }, p) => {
    for (const ev of engine.drainEvents()) {
      if (ev.type === "hit") {
        if (!attract) sound.playHit(ev.combo, ev.perfect);
        const color = ev.kind === "surge" ? COLORS.surge : COLORS.pulse;
        spawnBurst(p, ev.lane, ev.y, color, ev.perfect ? `PERFECT +${ev.gained}` : `+${ev.gained}`);
      } else if (ev.type === "glitch") {
        if (!attract) {
          sound.playGlitch();
          shakeTime = 0.18;
        }
        spawnBurst(p, ev.lane, ev.y, COLORS.glitch, "GLITCH -1 SHIELD");
      } else if (ev.type === "whiff") {
        if (!attract) sound.playWhiff();
      } else if (ev.type === "upgrade_prompt") {
        if (!attract) showUpgradeOverlay(ev.choices);
      } else if (ev.type === "clutch_prompt") {
        if (!attract) sound.playUpgrade();
      } else if (ev.type === "clutch_resolved") {
        spawnBurst(p, ev.choice === "risk" ? 0 : LANES - 1, CATCH_Y, ev.choice === "risk" ? COLORS.risk : COLORS.pulse,
          ev.choice === "risk" ? "ALL-IN: 2x RISK" : "SAFE: +1 SHIELD");
      } else if (ev.type === "clutch_end" && ev.clean) {
        spawnBurst(p, 1, 0.5, COLORS.surge, `CLUTCH! +${ev.bonus}`);
      }
    }
  });
}

// ---------- Booth attract mode ----------

function startAttract() {
  if (attract || roundActive()) return;
  mode = "solo";
  const rng = mulberry32(Date.now() >>> 0);
  const engine = new CloudPulseEngine(rng, { duration: settings.duration, upgrades: false });
  engine.start();
  attract = { engine, rng };
  players = [{ label: "Demo", engine }];
  buildHud();
  buildLaneBar();
  overlayGameOver.hidden = true;
  overlayStart.hidden = false;
  overlayStart.classList.add("demo");
  demoBadge.hidden = false;
}

function stopAttract() {
  if (!attract) return;
  attract = null;
  players = [];
  particles = [];
  popups = [];
  overlayStart.classList.remove("demo");
  demoBadge.hidden = true;
  lastInputAt = performance.now();
}

// ---------- Rendering ----------

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 460;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawArena(engine, p, x0, w, h) {
  const laneW = w / LANES;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, 0, w, h);
  ctx.clip();

  if (engine.isRiskActive()) {
    ctx.fillStyle = "rgba(255, 138, 61, 0.07)";
    ctx.fillRect(x0, 0, w, h);
  }
  for (let i = 0; i < LANES; i++) {
    const lx = x0 + i * laneW;
    if (engine.laneFlash[i] > 0) {
      ctx.fillStyle = `rgba(0, 174, 239, ${engine.laneFlash[i] * 0.18})`;
      ctx.fillRect(lx, 0, laneW, h);
    }
    if (i > 0) {
      ctx.strokeStyle = COLORS.lane;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(lx, 0);
      ctx.lineTo(lx, h);
      ctx.stroke();
    }
  }

  const winPx = BASE_WINDOW * engine.windowScale * h;
  const catchY = CATCH_Y * h;
  ctx.fillStyle = "rgba(0, 174, 239, 0.11)";
  ctx.fillRect(x0, catchY - winPx, w, winPx * 2);
  ctx.strokeStyle = engine.isRiskActive() ? COLORS.risk : COLORS.pulse;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, catchY);
  ctx.lineTo(x0 + w, catchY);
  ctx.stroke();

  ctx.fillStyle = COLORS.muted;
  ctx.font = "600 12px Inter, system-ui, sans-serif";
  ctx.textAlign = "left";
  if (players.length > 1) ctx.fillText(players[p].label, x0 + 12, 22);
  ctx.textAlign = "right";
  const tag = engine.isRiskActive() ? `ALL-IN ${engine.riskTimer.toFixed(1)}s` : `PHASE ${engine.getPhase()} / 4`;
  ctx.fillStyle = engine.isRiskActive() ? COLORS.risk : COLORS.muted;
  ctx.fillText(tag, x0 + w - 12, 22);

  for (const e of engine.entities) {
    const cx = x0 + (e.lane + 0.5) * laneW;
    const cy = e.y * h;
    const r = e.kind === "surge" ? 20 : (e.kind === "glitch" ? 18 : 17);
    ctx.save();
    if (e.kind === "glitch") {
      ctx.fillStyle = COLORS.glitch;
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-r * 0.75, -r * 0.75, r * 1.5, r * 1.5);
    } else {
      ctx.fillStyle = e.kind === "surge" ? COLORS.surge : COLORS.pulse;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (engine.state === "clutch") drawClutchPrompt(engine, x0, w, h);
  if (engine.state === "gameover" && players.length > 1) {
    ctx.fillStyle = "rgba(6, 10, 18, 0.72)";
    ctx.fillRect(x0, 0, w, h);
    ctx.fillStyle = COLORS.ink;
    ctx.textAlign = "center";
    ctx.font = "700 18px Inter, system-ui, sans-serif";
    ctx.fillText(`${players[p].label} done · ${Math.round(engine.score).toLocaleString()}`, x0 + w / 2, h / 2);
  }
  ctx.restore();
}

function drawClutchPrompt(engine, x0, w, h) {
  ctx.fillStyle = "rgba(6, 10, 18, 0.78)";
  ctx.fillRect(x0, 0, w, h);
  const cx = x0 + w / 2;
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.ink;
  ctx.font = `700 ${w < 420 ? 18 : 24}px Inter, system-ui, sans-serif`;
  ctx.fillText("CLUTCH CALL", cx, h * 0.3);
  ctx.font = "500 13px Inter, system-ui, sans-serif";
  ctx.fillStyle = COLORS.muted;
  ctx.fillText("The round is on the line. Make the call.", cx, h * 0.3 + 24);

  const laneW = w / LANES;
  const boxW = Math.min(laneW - 16, 190);
  const opts = [
    { lane: 0, title: "ALL-IN", lines: ["2x for 8 s, more glitches", "Clean = +600"], color: COLORS.risk },
    { lane: LANES - 1, title: "PLAY SAFE", lines: ["+1 shield", "+200 now"], color: COLORS.pulse },
  ];
  for (const o of opts) {
    const bx = x0 + (o.lane + 0.5) * laneW - boxW / 2;
    const by = h * 0.46;
    ctx.strokeStyle = o.color;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, boxW, 78);
    ctx.fillStyle = o.color;
    ctx.font = "700 15px Inter, system-ui, sans-serif";
    ctx.fillText(o.title, bx + boxW / 2, by + 24);
    ctx.fillStyle = COLORS.ink;
    ctx.font = "500 12px Inter, system-ui, sans-serif";
    o.lines.forEach((line, i) => ctx.fillText(line, bx + boxW / 2, by + 46 + i * 16));
  }
  const frac = Math.max(0, engine.clutchTimer / CLUTCH_DECIDE_SECONDS);
  ctx.fillStyle = COLORS.pulse;
  ctx.fillRect(x0 + w * 0.2, h * 0.46 + 96, w * 0.6 * frac, 4);
  ctx.fillStyle = COLORS.muted;
  ctx.font = "500 11px Inter, system-ui, sans-serif";
  ctx.fillText("Left lane = All-in · Right lane = Safe · no call = Safe", cx, h * 0.46 + 118);
}

function drawFrame(dt) {
  resizeCanvas();
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 460;
  ctx.clearRect(0, 0, w, h);
  if (!players.length) return;
  const reducedMotion = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  ctx.save();
  if (shakeTime > 0 && !reducedMotion) {
    shakeTime = Math.max(0, shakeTime - dt);
    const mag = 5 * (shakeTime / 0.18);
    ctx.translate((Math.random() - 0.5) * mag * 2, (Math.random() - 0.5) * mag * 2);
  }
  const half = w / players.length;
  players.forEach(({ engine }, p) => drawArena(engine, p, p * half, half, h));
  if (players.length > 1) {
    ctx.fillStyle = "#213454";
    ctx.fillRect(half - 1, 0, 2, h);
  }
  ctx.restore();

  particles = particles.filter((pt) => pt.life > 0);
  for (const pt of particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
    ctx.fill();
  }
  popups = popups.filter((pt) => pt.life > 0);
  ctx.textAlign = "center";
  ctx.font = "700 13px Inter, system-ui, sans-serif";
  for (const pt of popups) {
    pt.life -= dt;
    pt.y -= 36 * dt;
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.fillStyle = pt.color;
    ctx.fillText(pt.text, pt.x, pt.y);
  }
  ctx.globalAlpha = 1;
}

let lastTs = performance.now();
function loop(now) {
  const dt = Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;

  if (attract) {
    const lane = autopilotLane(attract.engine, attract.rng);
    if (lane >= 0) attract.engine.triggerLane(lane);
    if (attract.engine.state === "gameover") attract.engine.start();
  }

  const wasActive = roundActive() && !attract;
  players.forEach((pl) => pl.engine.update(dt));
  processEvents();
  syncHud();
  if (wasActive && !roundActive()) finishRound();

  if (!attract && !roundActive() && operatorPanel.hidden && overlayGameOver.hidden
      && now - lastInputAt >= ATTRACT_AFTER_MS) startAttract();
  drawFrame(dt);
  requestAnimationFrame(loop);
}

// ---------- Operator panel (Shift + O): round length, reset board ----------

function toggleOperator(force) {
  const focusInPanel = operatorPanel.contains(document.activeElement);
  operatorPanel.hidden = force === undefined ? !operatorPanel.hidden : !force;
  opDuration.value = String(settings.duration);
  renderTelemetrySummary();
  lastInputAt = performance.now();
  if (operatorPanel.hidden && focusInPanel) {
    canvas.focus({ preventScroll: true });
  }
}

function downloadBlob(blob, filename) {
  if (typeof URL === "undefined" || !URL.createObjectURL) return;
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1500);
}

function downloadScoreCardPng() {
  if (!lastResult) return;
  const card = document.createElement("canvas");
  card.width = 1080;
  card.height = 600;
  const c = card.getContext("2d");
  if (!c) return;
  const bg = c.createLinearGradient(0, 0, 1080, 600);
  bg.addColorStop(0, "#0a1629");
  bg.addColorStop(1, "#060a12");
  c.fillStyle = bg;
  c.fillRect(0, 0, 1080, 600);
  c.strokeStyle = "#00aeef";
  c.lineWidth = 4;
  c.strokeRect(28, 28, 1024, 544);

  c.fillStyle = "#00aeef";
  c.font = "700 24px Inter, system-ui, sans-serif";
  c.fillText("CLOUDPULSE 60 · BOOTH SCORE CARD", 64, 88);
  c.fillStyle = "#8ea5c6";
  c.font = "500 18px ui-monospace, monospace";
  c.fillText(`SEED ${lastResult.seedCode} · ${lastResult.mode.toUpperCase()} · ${settings.duration}s`, 64, 120);

  const best = lastResult.summaries.reduce((a, b) => (b.score > a.score ? b : a));
  const tag = (playerNameInput.value || "BOOTH PLAYER").trim().slice(0, 16) || "BOOTH PLAYER";
  c.fillStyle = "#ecf4ff";
  c.font = "800 54px Inter, system-ui, sans-serif";
  c.fillText(lastResult.mode === "duel"
    ? `P1 ${lastResult.summaries[0].score.toLocaleString()} vs P2 ${lastResult.summaries[1].score.toLocaleString()}`
    : `${tag} · ${best.score.toLocaleString()} PTS`, 64, 225);

  c.fillStyle = "#f5c542";
  c.font = "800 112px Inter, system-ui, sans-serif";
  c.fillText(best.rank, 880, 230);

  const stats = [
    ["BEST SCORE", best.score.toLocaleString()],
    ["MAX COMBO", `${Math.max(...lastResult.summaries.map((s) => s.maxCombo))}x`],
    ["ACCURACY", `${Math.max(...lastResult.summaries.map((s) => s.accuracyPct))}%`],
    ["CLUTCH WINS", String(lastResult.summaries.reduce((a, s) => a + (s.clutchWins || 0), 0))],
  ];
  stats.forEach(([label, val], idx) => {
    const x = 64 + idx * 242;
    c.fillStyle = "#0e1624";
    c.fillRect(x, 310, 220, 130);
    c.strokeStyle = "#213454";
    c.lineWidth = 2;
    c.strokeRect(x, 310, 220, 130);
    c.fillStyle = "#8ea5c6";
    c.font = "600 15px Inter, system-ui, sans-serif";
    c.fillText(label, x + 20, 350);
    c.fillStyle = "#ecf4ff";
    c.font = "800 36px Inter, system-ui, sans-serif";
    c.fillText(val, x + 20, 405);
  });

  c.fillStyle = "#8ea5c6";
  c.font = "500 18px Inter, system-ui, sans-serif";
  c.fillText("Play the exact same pattern with ?seed=" + lastResult.seedCode, 64, 520);

  if (typeof card.toBlob === "function") {
    card.toBlob((blob) => { if (blob) downloadBlob(blob, `cloudpulse60-${lastResult.seedCode}.png`); }, "image/png");
  }
}

$("op-export-csv")?.addEventListener("click", () => {
  const csv = buildTelemetryCsv(loadTelemetry());
  if (typeof Blob !== "undefined") {
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), "cloudpulse60-booth-telemetry.csv");
  }
});

opDuration.addEventListener("change", () => {
  settings.duration = Number(opDuration.value);
  saveJson(SETTINGS_KEY, settings);
});

$("op-reset").addEventListener("click", () => {
  if (!confirm("Clear the booth leaderboard on this device?")) return;
  saveJson(STORAGE_KEY, []);
  renderLeaderboard();
});
$("op-close").addEventListener("click", () => toggleOperator(false));

// ---------- Bindings ----------

$("btn-solo").addEventListener("click", () => startRound("solo"));
$("btn-duel").addEventListener("click", () => startRound("duel"));
$("btn-restart").addEventListener("click", () => startRound(mode));
$("btn-play-again").addEventListener("click", () => startRound(lastResult?.mode || "solo"));
$("btn-back-to-menu").addEventListener("click", () => {
  players = [];
  lastResult = null;
  hudEl.innerHTML = "";
  laneBar.innerHTML = "";
  renderUpgradeList();
  overlayGameOver.hidden = true;
  overlayStart.hidden = false;
  lastInputAt = performance.now();
  canvas.focus({ preventScroll: true });
});

btnMute.addEventListener("click", () => {
  sound.muted = !sound.muted;
  btnMute.textContent = sound.muted ? "Sound: off" : "Sound: on";
  btnMute.setAttribute("aria-pressed", String(sound.muted));
  if (roundActive() && !attract && overlayUpgrade.hidden) canvas.focus({ preventScroll: true });
});

btnSaveScore.addEventListener("click", () => {
  if (!lastResult || scoreSaved) return;
  const best = lastResult.summaries.reduce((a, b) => (b.score > a.score ? b : a));
  const tag = (playerNameInput.value || "PLAYER").trim().slice(0, 16) || "PLAYER";
  saveJson(STORAGE_KEY, mergeLeaderboard(loadLeaderboard(), {
    name: tag,
    score: best.score,
    rank: best.rank,
    accuracyPct: best.accuracyPct,
  }));
  renderLeaderboard();
  scoreSaved = true;
  btnSaveScore.disabled = true;
  btnSaveScore.textContent = "Saved";
});

btnCopyCard.addEventListener("click", async () => {
  if (!lastResult) return;
  const s = lastResult.summaries;
  const text = lastResult.mode === "duel"
    ? `CloudPulse 60 duel (${lastResult.seedCode}) — P1 ${s[0].score} vs P2 ${s[1].score}`
    : `CloudPulse 60 (${lastResult.seedCode}) — Rank ${s[0].rank} (${s[0].rankTitle}) | Score ${s[0].score} | Max combo ${s[0].maxCombo} | Accuracy ${s[0].accuracyPct}%`;
  try {
    await navigator.clipboard.writeText(text);
    btnCopyCard.textContent = "Copied";
    setTimeout(() => { btnCopyCard.textContent = "Copy score"; }, 1400);
  } catch {}
});

btnDownloadCard?.addEventListener("click", () => downloadScoreCardPng());

btnCopyChallenge?.addEventListener("click", async () => {
  if (!lastResult) return;
  try {
    const base = `${window.location?.origin || ""}${window.location?.pathname || ""}`;
    const url = `${base}?seed=${encodeURIComponent(lastResult.seedCode)}&mode=${lastResult.mode}`;
    await navigator.clipboard.writeText(url);
    btnCopyChallenge.textContent = "Link copied";
    setTimeout(() => { btnCopyChallenge.textContent = "Challenge link"; }, 1400);
  } catch {}
});

window.addEventListener("keydown", (ev) => {
  if (ev.defaultPrevented || ev.isComposing) return;
  lastInputAt = performance.now();
  if (ev.key === "Escape" && !operatorPanel.hidden) {
    ev.preventDefault();
    toggleOperator(false);
    return;
  }
  if (ev.target?.closest?.("input, select, textarea, button, a[href], [contenteditable]")) return;
  const k = ev.key.toLowerCase();
  if (ev.shiftKey && k === "o") {
    toggleOperator();
    return;
  }
  if (!operatorPanel.hidden) return;
  if (attract) {
    stopAttract();
    return;
  }
  if (!roundActive()) {
    if (k === " " || k === "enter" || k === "1") {
      ev.preventDefault();
      startRound(k === " " && lastResult ? lastResult.mode : "solo");
    } else if (k === "2") {
      startRound("duel");
    }
    return;
  }
  const solo = players[0].engine;
  if (mode === "solo" && solo.state === "upgrade") {
    if (k === "1") selectUpgrade(0);
    else if (k === "2") selectUpgrade(1);
    return;
  }
  const hit = KEYMAP[k];
  if (!hit) return;
  ev.preventDefault();
  press(mode === "solo" ? 0 : hit[0], hit[1]);
});

window.addEventListener("pointerdown", () => { lastInputAt = performance.now(); if (attract) stopAttract(); }, true);

initChallengeFromUrl();
renderLeaderboard();
renderTelemetrySummary();
renderUpgradeList();
requestAnimationFrame(loop);
