// Pure game logic engine for CloudPulse 60 (DOM-free for deterministic Node testing).

export const GAME_DURATION = 60.0;
export const LANES = 3;
export const CATCH_Y = 0.84;
export const BASE_WINDOW = 0.095;
export const UPGRADE_MARKS = [45, 30, 15];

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
  constructor(rng = Math.random) {
    this.rng = rng;
    this.reset();
  }

  reset() {
    this.state = "idle"; // idle | playing | upgrade | gameover
    this.timeLeft = GAME_DURATION;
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
  }

  start() {
    this.reset();
    this.state = "playing";
    this.events.push({ type: "start" });
  }

  getPhase() {
    if (this.elapsed < 15) return 1;
    if (this.elapsed < 30) return 2;
    if (this.elapsed < 45) return 3;
    return 4;
  }

  getMultiplier() {
    const comboMult = 1 + Math.min(Math.floor(this.combo / 8) * 0.25, 2.0);
    return Math.round((comboMult + this.bonusMult) * 100) / 100;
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
    if (roll < (phase >= 3 ? 0.2 : 0.14)) kind = "glitch";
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

  triggerLane(lane) {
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
    if (this.state !== "playing") return;

    this.elapsed += dt;
    this.timeLeft = Math.max(0, GAME_DURATION - this.elapsed);

    // Check tactical upgrade checkpoints (45s, 30s, 15s remaining)
    for (const mark of UPGRADE_MARKS) {
      if (this.timeLeft <= mark && !this.triggeredMarks.has(mark)) {
        this.triggeredMarks.add(mark);
        this.pendingChoices = this.pickUpgradePair();
        this.state = "upgrade";
        this.events.push({ type: "upgrade_prompt", mark, choices: this.pendingChoices });
        return;
      }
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
