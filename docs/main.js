import {
  CloudPulseEngine,
  CATCH_Y,
  BASE_WINDOW,
  LANES,
  mergeLeaderboard,
} from "./engine.js";
import { SoundSynth } from "./audio.js";

const STORAGE_KEY = "cloudpulse60_leaderboard_v1";

const canvas = document.getElementById("game-canvas");
const ctx = canvas.getContext("2d");

const hudScore = document.getElementById("hud-score");
const hudTime = document.getElementById("hud-time");
const hudCombo = document.getElementById("hud-combo");
const hudMult = document.getElementById("hud-mult");
const hudShields = document.getElementById("hud-shields");

const overlayStart = document.getElementById("overlay-start");
const overlayUpgrade = document.getElementById("overlay-upgrade");
const overlayGameOver = document.getElementById("overlay-gameover");
const upgradeChoicesEl = document.getElementById("upgrade-choices");
const upgradeListEl = document.getElementById("upgrade-list");
const leaderboardEl = document.getElementById("leaderboard");

const goRank = document.getElementById("go-rank");
const goTitle = document.getElementById("go-title");
const goSub = document.getElementById("go-sub");
const goScore = document.getElementById("go-score");
const goCombo = document.getElementById("go-combo");
const goAcc = document.getElementById("go-acc");
const playerNameInput = document.getElementById("player-name");

const btnStart = document.getElementById("btn-start");
const btnRestart = document.getElementById("btn-restart");
const btnMute = document.getElementById("btn-mute");
const btnPlayAgain = document.getElementById("btn-play-again");
const btnSaveScore = document.getElementById("btn-save-score");
const btnCopyCard = document.getElementById("btn-copy-card");
const laneButtons = [...document.querySelectorAll(".lane-btn")];

const engine = new CloudPulseEngine();
const sound = new SoundSynth();

let particles = [];
let popups = [];
let lastSummary = null;
let scoreSaved = false;

function loadLeaderboard() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLeaderboard(rows) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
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
  if (!engine.activeUpgrades.length) {
    const li = document.createElement("li");
    li.textContent = "None yet — unlocks every 15s.";
    upgradeListEl.appendChild(li);
    return;
  }
  for (const name of engine.activeUpgrades) {
    const li = document.createElement("li");
    li.textContent = name;
    upgradeListEl.appendChild(li);
  }
}

function spawnBurst(lane, yNorm, color, label) {
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 460;
  const x = ((lane + 0.5) / LANES) * w;
  const y = yNorm * h;
  for (let i = 0; i < 14; i++) {
    const angle = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
    const spd = 70 + Math.random() * 140;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * spd,
      vy: Math.sin(angle) * spd,
      life: 0.42,
      maxLife: 0.42,
      color,
      size: 2.5 + Math.random() * 2.5,
    });
  }
  if (label) {
    popups.push({ x, y: y - 14, text: label, color, life: 0.65, maxLife: 0.65 });
  }
}

function startRound() {
  particles = [];
  popups = [];
  lastSummary = null;
  scoreSaved = false;
  btnSaveScore.disabled = false;
  btnSaveScore.textContent = "Save";
  overlayStart.hidden = true;
  overlayUpgrade.hidden = true;
  overlayGameOver.hidden = true;
  engine.start();
  sound.ensure();
  renderUpgradeList();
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
  if (engine.chooseUpgrade(idx)) {
    sound.playUpgrade();
    overlayUpgrade.hidden = true;
    renderUpgradeList();
    syncHud();
  }
}

function showGameOver(summary, reason) {
  lastSummary = summary;
  goRank.textContent = summary.rank;
  goTitle.textContent = summary.rankTitle;
  goSub.textContent = reason === "shields_depleted"
    ? "Integrity shields depleted. Watch out for red corrupt glitches!"
    : "60 seconds complete. Save your score to the booth leaderboard!";
  goScore.textContent = summary.score.toLocaleString();
  goCombo.textContent = String(summary.maxCombo);
  goAcc.textContent = `${summary.accuracyPct}%`;
  overlayUpgrade.hidden = true;
  overlayGameOver.hidden = false;
  sound.playGameOver();
}

function handleLanePress(lane) {
  const btn = laneButtons[lane];
  if (btn) {
    btn.classList.add("pressed");
    setTimeout(() => btn.classList.remove("pressed"), 110);
  }
  if (engine.state !== "playing") return;
  engine.triggerLane(lane);
  processEvents();
  syncHud();
}

function processEvents() {
  for (const ev of engine.drainEvents()) {
    if (ev.type === "hit") {
      sound.playHit(ev.combo, ev.perfect);
      const color = ev.kind === "surge" ? "#f5c542" : "#00aeef";
      const label = ev.perfect ? `PERFECT +${ev.gained}` : `+${ev.gained}`;
      spawnBurst(ev.lane, ev.y, color, label);
    } else if (ev.type === "glitch") {
      sound.playGlitch();
      spawnBurst(ev.lane, ev.y, "#fe315d", "GLITCH -1 SHIELD");
    } else if (ev.type === "whiff") {
      sound.playWhiff();
    } else if (ev.type === "upgrade_prompt") {
      showUpgradeOverlay(ev.choices);
    } else if (ev.type === "gameover") {
      showGameOver(ev.summary, ev.reason);
    }
  }
}

function syncHud() {
  hudScore.textContent = Math.round(engine.score).toLocaleString();
  hudTime.textContent = `${engine.timeLeft.toFixed(1)}s`;
  hudCombo.textContent = String(engine.combo);
  hudMult.textContent = `${engine.getMultiplier().toFixed(2)}x`;
  hudShields.textContent = `${engine.shields} / ${engine.maxShields}`;
}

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

function drawFrame(dt) {
  resizeCanvas();
  const w = canvas.clientWidth || 720;
  const h = canvas.clientHeight || 460;
  const laneW = w / LANES;

  ctx.clearRect(0, 0, w, h);

  // Subtle vertical lanes & flash feedback
  for (let i = 0; i < LANES; i++) {
    const x0 = i * laneW;
    if (engine.laneFlash[i] > 0) {
      ctx.fillStyle = `rgba(0, 174, 239, ${engine.laneFlash[i] * 0.18})`;
      ctx.fillRect(x0, 0, laneW, h);
    }
    if (i > 0) {
      ctx.strokeStyle = "rgba(33, 52, 84, 0.7)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, h);
      ctx.stroke();
    }
  }

  // Catch zone band
  const winPx = BASE_WINDOW * engine.windowScale * h;
  const catchY = CATCH_Y * h;
  ctx.fillStyle = "rgba(0, 174, 239, 0.11)";
  ctx.fillRect(0, catchY - winPx, w, winPx * 2);
  ctx.strokeStyle = "#00aeef";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, catchY);
  ctx.lineTo(w, catchY);
  ctx.stroke();

  // Phase badge in top-right corner of arena
  ctx.fillStyle = "rgba(142, 165, 198, 0.75)";
  ctx.font = "600 12px Inter, system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(`PHASE ${engine.getPhase()} / 4`, w - 12, 22);

  // Draw incoming pulses
  for (const e of engine.entities) {
    const cx = (e.lane + 0.5) * laneW;
    const cy = e.y * h;
    const r = e.kind === "surge" ? 20 : (e.kind === "glitch" ? 18 : 17);

    ctx.save();
    if (e.kind === "glitch") {
      ctx.fillStyle = "#fe315d";
      ctx.shadowColor = "#fe315d";
      ctx.shadowBlur = 14;
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-r * 0.75, -r * 0.75, r * 1.5, r * 1.5);
    } else {
      const color = e.kind === "surge" ? "#f5c542" : "#00aeef";
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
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

  // Particles
  particles = particles.filter((p) => p.life > 0);
  for (const p of particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const alpha = Math.max(0, p.life / p.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Floating score popups
  popups = popups.filter((p) => p.life > 0);
  ctx.textAlign = "center";
  ctx.font = "800 13px Inter, system-ui, sans-serif";
  for (const p of popups) {
    p.life -= dt;
    p.y -= 36 * dt;
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
}

let lastTs = performance.now();
function loop(now) {
  const dt = Math.min((now - lastTs) / 1000, 0.05);
  lastTs = now;
  engine.update(dt);
  processEvents();
  syncHud();
  drawFrame(dt);
  requestAnimationFrame(loop);
}

// Event bindings
btnStart.addEventListener("click", startRound);
btnRestart.addEventListener("click", startRound);
btnPlayAgain.addEventListener("click", startRound);

btnMute.addEventListener("click", () => {
  sound.muted = !sound.muted;
  btnMute.textContent = sound.muted ? "Sound: OFF" : "Sound: ON";
  btnMute.setAttribute("aria-pressed", String(sound.muted));
});

btnSaveScore.addEventListener("click", () => {
  if (!lastSummary || scoreSaved) return;
  const tag = (playerNameInput.value || "PLAYER").trim().slice(0, 16) || "PLAYER";
  const next = mergeLeaderboard(loadLeaderboard(), {
    name: tag,
    score: lastSummary.score,
    rank: lastSummary.rank,
    accuracyPct: lastSummary.accuracyPct,
  });
  saveLeaderboard(next);
  renderLeaderboard();
  scoreSaved = true;
  btnSaveScore.disabled = true;
  btnSaveScore.textContent = "Saved";
});

btnCopyCard.addEventListener("click", async () => {
  if (!lastSummary) return;
  const text = `CloudPulse 60 — Rank ${lastSummary.rank} (${lastSummary.rankTitle}) | Score: ${lastSummary.score} | Max Combo: ${lastSummary.maxCombo} | Accuracy: ${lastSummary.accuracyPct}%`;
  try {
    await navigator.clipboard.writeText(text);
    btnCopyCard.textContent = "Copied!";
    setTimeout(() => { btnCopyCard.textContent = "Copy Score"; }, 1400);
  } catch {}
});

laneButtons.forEach((btn) => {
  const lane = Number(btn.dataset.lane);
  btn.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    handleLanePress(lane);
  });
});

window.addEventListener("keydown", (ev) => {
  if (ev.target && ev.target.tagName === "INPUT") return;
  const k = ev.key.toLowerCase();
  if (engine.state === "idle" || engine.state === "gameover") {
    if (k === " " || k === "enter") {
      ev.preventDefault();
      startRound();
    }
    return;
  }
  if (engine.state === "upgrade") {
    if (k === "1") selectUpgrade(0);
    else if (k === "2") selectUpgrade(1);
    return;
  }
  if (k === "a" || k === "arrowleft") handleLanePress(0);
  else if (k === "s" || k === "arrowdown") handleLanePress(1);
  else if (k === "d" || k === "arrowright") handleLanePress(2);
});

renderLeaderboard();
renderUpgradeList();
syncHud();
requestAnimationFrame(loop);
