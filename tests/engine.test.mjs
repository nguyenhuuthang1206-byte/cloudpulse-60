import assert from "node:assert/strict";
import test from "node:test";
import {
  CloudPulseEngine,
  CATCH_Y,
  GAME_DURATION,
  computeRank,
  mergeLeaderboard,
} from "../docs/engine.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("engine starts cleanly, scores Perfect/Good hits, and handles glitches", () => {
  const engine = new CloudPulseEngine(mulberry32(42));
  engine.start();
  assert.equal(engine.state, "playing");
  assert.equal(engine.timeLeft, GAME_DURATION);

  engine.entities = [
    { id: 1, lane: 0, y: CATCH_Y, speed: 0.4, kind: "pulse", resolved: false },
    { id: 2, lane: 1, y: CATCH_Y, speed: 0.4, kind: "surge", resolved: false },
    { id: 3, lane: 2, y: CATCH_Y, speed: 0.4, kind: "glitch", resolved: false },
  ];

  const r0 = engine.triggerLane(0);
  assert.equal(r0.outcome, "perfect");
  assert.ok(engine.score > 0);
  assert.equal(engine.combo, 1);

  const r1 = engine.triggerLane(1);
  assert.equal(r1.outcome, "perfect");
  assert.equal(engine.combo, 2);

  const shieldsBefore = engine.shields;
  const r2 = engine.triggerLane(2);
  assert.equal(r2.outcome, "glitch");
  assert.equal(engine.shields, shieldsBefore - 1);
  assert.equal(engine.combo, 0);
});

test("tactical upgrades trigger at 45s, 30s, 15s and apply buffs", () => {
  const engine = new CloudPulseEngine(mulberry32(99));
  engine.start();
  let upgradeCount = 0;

  for (let step = 0; step < 4000 && engine.state !== "gameover"; step++) {
    engine.update(0.02);
    if (engine.state === "upgrade") {
      assert.equal(engine.pendingChoices.length, 2);
      assert.equal(engine.chooseUpgrade(0), true);
      upgradeCount += 1;
    }
  }

  assert.equal(upgradeCount, 3);
  assert.equal(engine.state, "gameover");
  assert.equal(engine.activeUpgrades.length, 3);
});

test("leaderboard sorting and rank grading stay consistent", () => {
  assert.equal(computeRank(9500, 90).grade, "S");
  assert.equal(computeRank(6500, 75).grade, "A");
  assert.equal(computeRank(3500, 60).grade, "B");
  assert.equal(computeRank(1000, 50).grade, "C");

  const board = mergeLeaderboard(
    [{ name: "A", score: 5000, rank: "B", accuracyPct: 80 }],
    { name: "B", score: 8200, rank: "A", accuracyPct: 88 },
  );
  assert.equal(board[0].name, "B");
  assert.equal(board[1].name, "A");
});

test("stress test: 200 full 60-second simulated rounds complete with zero NaN or stuck states", () => {
  for (let round = 0; round < 200; round++) {
    const engine = new CloudPulseEngine(mulberry32(1000 + round));
    engine.start();

    let ticks = 0;
    while (engine.state !== "gameover" && ticks < 5000) {
      ticks += 1;
      engine.update(0.02);
      if (engine.state === "upgrade") {
        engine.chooseUpgrade(round % 2);
        continue;
      }
      // Simulate player reacting to non-glitch entities near CATCH_Y
      for (const e of engine.entities) {
        if (!e.resolved && e.kind !== "glitch" && Math.abs(e.y - CATCH_Y) <= 0.03) {
          engine.triggerLane(e.lane);
        }
      }
    }

    assert.equal(engine.state, "gameover", `Round ${round} did not reach gameover`);
    const summary = engine.getSummary();
    assert.ok(Number.isFinite(summary.score) && summary.score > 0);
    assert.ok(Number.isFinite(summary.accuracyPct) && summary.accuracyPct >= 0 && summary.accuracyPct <= 100);
    assert.ok(["S", "A", "B", "C"].includes(summary.rank));
  }
});
