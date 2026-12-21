// Pure game logic engine for CloudPulse 60 (DOM-free for deterministic Node testing).

export const GAME_DURATION = 60.0;
export const LANES = 3;
export const CATCH_Y = 0.84;
export const BASE_WINDOW = 0.095;
export const UPGRADE_MARKS = [45, 30, 15];
// Clutch Calls fire at these elapsed-time fractions of the round (between upgrade checkpoints).
export const CLUTCH_FRACTIONS = [0.37, 0.66];
export const CLUTCH_DECIDE_SECONDS = 3.0;
export const CLUTCH_RISK_SECONDS = 8.0;
export const CLUTCH_RISK_BONUS = 600;
export const CLUTCH_SAFE_BONUS = 200;

// Seeded PRNG so two players in Duel mode face the exact same pulse pattern.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const UPGRADE_POOL = [
  { id: "overclock", name: "Overclock +0.5x", desc: "Permanent +0.5x score multiplier for the rest of the round." },
  { id: "wide_gate", name: "Wide Gate +35%", desc: "Expands the catch zone by 35% for cleaner Perfect hits." },
  { id: "shield_boost", name: "Shield Restore", desc: "Restores +2 Integrity Shields (up to 5) and clears active glitches." },
  { id: "tempo_lock", name: "Tempo Stabilizer", desc: "Slows incoming pulse speed by 15% while keeping full score." },
];

export function computeRank(score, accuracyPct) {
  if (score >= 9000 && accuracyPct >= 82) return { grade: "S", title: "Apex Signal" };
  if (score >= 6000 && accuracyPct >= 70) return { grade: "A", title: "Pro Reflex" };
  if (score >= 3200) return { grade: "B", title: "Rising Contender" };
  return { grade: "C", title: "Booth Challenger" };
}

export class CloudPulseEngine {
  constructor(rng = Math.random, options = {}) {
    this.rng = rng;
    this.duration = Number(options.duration) > 0 ? Number(options.duration) : GAME_DURATION;
    this.upgradesEnabled = options.upgrades !== false;
    this.clutchEnabled = options.clutch !== false;
    this.reset();
  }

  reset() {
    this.state = "idle"; // idle | playing | upgrade | gameover
    this.timeLeft = this.duration;
    this.elapsed = 0;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.shields = 4;
    this.maxShields = 5;
    this.hits = 0;
    this.perfects = 0;
    this.misses = 0;
    this.glitchHits = 0;
    this.bonusMult = 0;
    this.windowScale = 1.0;
    this.speedScale = 1.0;
    this.nextId = 1;
    this.spawnTimer = 0.35;
    this.entities = [];
    this.events = [];
    this.triggeredMarks = new Set();
    this.pendingChoices = [];
    this.activeUpgrades = [];
    this.laneFlash = [0, 0, 0];
    this.clutchIndex = 0;
    this.clutchTimer = 0;
    this.riskTimer = 0;
    this.riskClean = true;
    this.clutchWins = 0;
  }

  start() {
    this.reset();
    this.state = "playing";
    this.events.push({ type: "start" });
  }

  getPhase() {
    const f = this.elapsed / this.duration;
    if (f < 0.25) return 1;
    if (f < 0.5) return 2;
    if (f < 0.75) return 3;
    return 4;
  }

  isRiskActive() {
    return this.riskTimer > 0;
  }

  getMultiplier() {
    const comboMult = 1 + Math.min(Math.floor(this.combo / 8) * 0.25, 2.0);
    const riskMult = this.riskTimer > 0 ? 1.0 : 0;
    return Math.round((comboMult + this.bonusMult + riskMult) * 100) / 100;
  }

  getAccuracyPct() {
    const total = this.hits + this.misses;
    if (total === 0) return 100;
    return Math.round((this.hits / total) * 1000) / 10;
  }

  getSummary() {
    const acc = this.getAccuracyPct();
    const rank = computeRank(this.score, acc);
    return {
      score: Math.round(this.score),
      maxCombo: this.maxCombo,
      hits: this.hits,
      perfects: this.perfects,
      misses: this.misses,
      glitchHits: this.glitchHits,
      accuracyPct: acc,
      rank: rank.grade,
      rankTitle: rank.title,
      upgrades: [...this.activeUpgrades],
      clutchWins: this.clutchWins,
    };
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  spawnEntity() {
    const phase = this.getPhase();
    const lane = Math.floor(this.rng() * LANES);
    const roll = this.rng();
    let kind = "pulse";
    const glitchRate = this.riskTimer > 0 ? 0.32 : (phase >= 3 ? 0.2 : 0.14);
    if (roll < glitchRate) kind = "glitch";
    else if (roll > 0.84) kind = "surge";

    const baseSpeed = 0.34 + (phase - 1) * 0.065;
    const speed = baseSpeed * this.speedScale * (kind === "surge" ? 1.12 : 1.0);
    this.entities.push({
      id: this.nextId++,
      lane,
      y: -0.05,
      speed,
      kind, // pulse | surge | glitch
      resolved: false,
    });
  }

  pickUpgradePair() {
    const pool = UPGRADE_POOL.slice();
    const firstIdx = Math.floor(this.rng() * pool.length);
    const first = pool.splice(firstIdx, 1)[0];
    const secondIdx = Math.floor(this.rng() * pool.length);
    const second = pool.splice(secondIdx, 1)[0];
    return [first, second];
  }

  chooseUpgrade(index) {
    if (this.state !== "upgrade") return false;
    const choice = this.pendingChoices[index];
    if (!choice) return false;

    if (choice.id === "overclock") this.bonusMult += 0.5;
    else if (choice.id === "wide_gate") this.windowScale = Math.min(this.windowScale + 0.35, 1.85);
    else if (choice.id === "shield_boost") {
      this.shields = Math.min(this.maxShields, this.shields + 2);
      this.entities = this.entities.filter((e) => e.kind !== "glitch");
    } else if (choice.id === "tempo_lock") {
      this.speedScale = Math.max(0.68, this.speedScale * 0.85);
    }

    this.activeUpgrades.push(choice.name);
    this.pendingChoices = [];
    this.state = "playing";
    this.events.push({ type: "upgrade_applied", upgrade: choice });
    return true;
  }

  // Clutch Call: the round freezes for up to 3 s. Left lane = go all-in (Risk), right lane = play it safe.
  // Risk: +1.0x multiplier and more glitches for 8 s; finishing it without touching a glitch pays a bonus.
  // Safe: +1 shield and a small flat bonus. No answer in time counts as Safe.
  resolveClutch(choice) {
    if (this.state !== "clutch") return false;
    if (choice === "risk") {
      this.riskTimer = CLUTCH_RISK_SECONDS;
      this.riskClean = true;
    } else {
      choice = "safe";
      this.shields = Math.min(this.maxShields, this.shields + 1);
      this.score += CLUTCH_SAFE_BONUS;
    }
    this.state = "playing";
    this.events.push({ type: "clutch_resolved", choice });
    return true;
  }

  triggerLane(lane) {
    if (this.state === "clutch") {
      if (lane === 0) this.resolveClutch("risk");
      else if (lane === LANES - 1) this.resolveClutch("safe");
      return null;
    }
    if (this.state !== "playing" || lane < 0 || lane >= LANES) return null;
    this.laneFlash[lane] = 1.0;

    const win = BASE_WINDOW * this.windowScale;
    let best = null;
    let bestDist = Infinity;

    for (const e of this.entities) {
      if (e.resolved || e.lane !== lane) continue;
      const d = Math.abs(e.y - CATCH_Y);
      if (d <= win && d < bestDist) {
        best = e;
        bestDist = d;
      }
    }

    if (!best) {
      this.combo = 0;
      this.misses += 1;
      this.events.push({ type: "whiff", lane });
      return { outcome: "whiff", lane };
    }

    best.resolved = true;
    if (best.kind === "glitch") {
      this.combo = 0;
      this.glitchHits += 1;
      if (this.riskTimer > 0) this.riskClean = false;
      this.shields = Math.max(0, this.shields - 1);
      this.events.push({ type: "glitch", lane, y: best.y });
      if (this.shields === 0) {
        this.state = "gameover";
        this.events.push({ type: "gameover", reason: "shields_depleted", summary: this.getSummary() });
      }
      return { outcome: "glitch", lane };
    }

    const isPerfect = bestDist <= win * 0.45;
    this.hits += 1;
    if (isPerfect) this.perfects += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    const basePts = best.kind === "surge" ? 220 : 120;
    const qualityMult = isPerfect ? 1.5 : 1.0;
    const gained = Math.round(basePts * qualityMult * this.getMultiplier());
    this.score += gained;

    this.events.push({
      type: "hit",
      lane,
      y: best.y,
      kind: best.kind,
      perfect: isPerfect,
      gained,
      combo: this.combo,
    });
    return { outcome: isPerfect ? "perfect" : "good", gained, lane };
  }

  update(dtRaw) {
    const dt = Math.min(Math.max(Number(dtRaw) || 0, 0), 0.1);
    for (let i = 0; i < LANES; i++) {
      this.laneFlash[i] = Math.max(0, this.laneFlash[i] - dt * 5.5);
    }
    if (this.state === "clutch") {
      this.clutchTimer -= dt;
      if (this.clutchTimer <= 0) this.resolveClutch("safe");
      return;
    }
    if (this.state !== "playing") return;

    this.elapsed += dt;
    this.timeLeft = Math.max(0, this.duration - this.elapsed);

    if (this.riskTimer > 0) {
      this.riskTimer = Math.max(0, this.riskTimer - dt);
      if (this.riskTimer === 0) {
        if (this.riskClean) {
          this.clutchWins += 1;
          this.score += CLUTCH_RISK_BONUS;
        }
        this.events.push({ type: "clutch_end", clean: this.riskClean, bonus: this.riskClean ? CLUTCH_RISK_BONUS : 0 });
      }
    }

    // Tactical upgrade checkpoints at 3/4, 1/2 and 1/4 of the round remaining (45s, 30s, 15s in a 60s round)
    for (const mark of UPGRADE_MARKS) {
      if (!this.upgradesEnabled) break;
      const at = (mark / GAME_DURATION) * this.duration;
      if (this.timeLeft <= at && !this.triggeredMarks.has(mark)) {
        this.triggeredMarks.add(mark);
        this.pendingChoices = this.pickUpgradePair();
        this.state = "upgrade";
        this.events.push({ type: "upgrade_prompt", mark, choices: this.pendingChoices });
        return;
      }
    }

    if (this.clutchEnabled && this.clutchIndex < CLUTCH_FRACTIONS.length
        && this.elapsed >= CLUTCH_FRACTIONS[this.clutchIndex] * this.duration) {
      this.clutchIndex += 1;
      this.state = "clutch";
      this.clutchTimer = CLUTCH_DECIDE_SECONDS;
      this.events.push({ type: "clutch_prompt", index: this.clutchIndex });
      return;
    }

    if (this.timeLeft <= 0) {
      this.state = "gameover";
      this.events.push({ type: "gameover", reason: "time_up", summary: this.getSummary() });
      return;
    }

    const phase = this.getPhase();
    const spawnInterval = Math.max(0.32, 0.72 - (phase - 1) * 0.11);
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnEntity();
      this.spawnTimer = spawnInterval * (0.85 + this.rng() * 0.3);
    }

    const missLimit = CATCH_Y + BASE_WINDOW * this.windowScale + 0.04;
    for (const e of this.entities) {
      if (e.resolved) continue;
      e.y += e.speed * dt;
      if (e.y > missLimit) {
        e.resolved = true;
        if (e.kind !== "glitch") {
          this.combo = 0;
          this.misses += 1;
          this.events.push({ type: "miss", lane: e.lane });
        }
      }
    }
    this.entities = this.entities.filter((e) => !e.resolved && e.y < 1.15);
  }
}

export function mergeLeaderboard(entries, nextEntry, maxRows = 10) {
  const clean = Array.isArray(entries) ? entries.filter((e) => e && typeof e.score === "number") : [];
  const merged = [...clean, nextEntry].sort((a, b) => b.score - a.score || (b.accuracyPct || 0) - (a.accuracyPct || 0));
  return merged.slice(0, maxRows);
}

// Booth attract mode: a simple autopilot that plays well but not perfectly, so the idle screen
// shows real gameplay. Returns the lane to press this frame, or -1.
export function autopilotLane(engine, rng = Math.random) {
  if (engine.state === "clutch") return rng() < 0.5 ? 0 : LANES - 1;
  if (engine.state !== "playing") return -1;
  const win = BASE_WINDOW * engine.windowScale * 0.4;
  for (const e of engine.entities) {
    if (e.resolved || e.kind === "glitch") continue;
    if (Math.abs(e.y - CATCH_Y) <= win) return rng() < 0.92 ? e.lane : -1;
  }
  return -1;
}

// Deterministic seed code helpers for shareable booth challenges (?seed=CP-XXXXXX)
export function formatSeedCode(seed) {
  const n = (Number(seed) >>> 0);
  return `CP-${n.toString(36).toUpperCase().padStart(6, "0")}`;
}

export function parseSeedInput(raw) {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase().replace(/^CP-/, "");
  if (!cleaned || !/^[0-9A-Z]{1,7}$/.test(cleaned)) return null;
  const parsed = parseInt(cleaned, 36);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 0xffffffff) return null;
  return parsed >>> 0;
}

// Local booth activation telemetry summary & safe CSV export
export function summarizeBoothTelemetry(runs) {
  const list = Array.isArray(runs) ? runs.filter((r) => r && typeof r.bestScore === "number") : [];
  let soloRuns = 0;
  let duelRuns = 0;
  let scoreSum = 0;
  let accSum = 0;
  let topScore = 0;
  let clutchWinsTotal = 0;
  for (const r of list) {
    if (r.mode === "duel") duelRuns += 1;
    else soloRuns += 1;
    scoreSum += r.bestScore;
    accSum += Number(r.accuracyPct) || 0;
    if (r.bestScore > topScore) topScore = r.bestScore;
    clutchWinsTotal += Number(r.clutchWins) || 0;
  }
  const totalRuns = list.length;
  return {
    totalRuns,
    soloRuns,
    duelRuns,
    totalPlayers: soloRuns + duelRuns * 2,
    avgScore: totalRuns ? Math.round(scoreSum / totalRuns) : 0,
    topScore,
    avgAccuracyPct: totalRuns ? Math.round(accSum / totalRuns) : 0,
    clutchWinsTotal,
  };
}

function escapeCsvCell(val) {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildTelemetryCsv(runs) {
  const header = ["timestamp", "mode", "duration_s", "seed_code", "best_score", "rank", "max_combo", "accuracy_pct", "clutch_wins"];
  const list = Array.isArray(runs) ? runs : [];
  const rows = list.map((r) => [
    r.ts || "",
    r.mode || "solo",
    r.duration ?? 60,
    r.seedCode || "",
    r.bestScore ?? 0,
    r.rank || "",
    r.maxCombo ?? 0,
    r.accuracyPct ?? 0,
    r.clutchWins ?? 0,
  ].map(escapeCsvCell).join(","));
  return [header.join(","), ...rows].join("\n");
}
