import test from "node:test";
import assert from "node:assert/strict";
import {
  CloudPulseEngine,
  mulberry32,
  formatSeedCode,
  parseSeedInput,
  summarizeBoothTelemetry,
  buildTelemetryCsv,
} from "../docs/engine.js";

test("formatSeedCode and parseSeedInput round-trip deterministic 32-bit seeds", () => {
  for (const seed of [0, 1, 42, 987654321, 0xdeadbeef, 0xffffffff]) {
    const code = formatSeedCode(seed);
    assert.match(code, /^CP-[0-9A-Z]{6,7}$/);
    assert.equal(parseSeedInput(code), seed >>> 0);
    assert.equal(parseSeedInput(code.toLowerCase()), seed >>> 0);
  }
  assert.equal(parseSeedInput(""), null);
  assert.equal(parseSeedInput("CP-!bad!"), null);
  assert.equal(parseSeedInput(null), null);
});

test("challenge URL seed reproduces the identical pulse sequence across separate sessions", () => {
  const code = formatSeedCode(20261221);
  const seed = parseSeedInput(code);
  const runA = new CloudPulseEngine(mulberry32(seed), { duration: 60, upgrades: false, clutch: false });
  const runB = new CloudPulseEngine(mulberry32(seed), { duration: 60, upgrades: false, clutch: false });
  runA.start();
  runB.start();
  for (let i = 0; i < 600; i++) {
    runA.update(0.05);
    runB.update(0.05);
  }
  assert.deepEqual(
    runA.entities.map((e) => [e.lane, e.kind, Math.round(e.y * 1000)]),
    runB.entities.map((e) => [e.lane, e.kind, Math.round(e.y * 1000)]),
  );
});

test("summarizeBoothTelemetry aggregates solo/duel player counts and averages accurately", () => {
  const empty = summarizeBoothTelemetry([]);
  assert.equal(empty.totalRuns, 0);
  assert.equal(empty.totalPlayers, 0);

  const summary = summarizeBoothTelemetry([
    { mode: "solo", bestScore: 3000, accuracyPct: 90, clutchWins: 1 },
    { mode: "duel", bestScore: 5000, accuracyPct: 96, clutchWins: 2 },
  ]);
  assert.equal(summary.totalRuns, 2);
  assert.equal(summary.soloRuns, 1);
  assert.equal(summary.duelRuns, 1);
  assert.equal(summary.totalPlayers, 3);
  assert.equal(summary.avgScore, 4000);
  assert.equal(summary.topScore, 5000);
  assert.equal(summary.avgAccuracyPct, 93);
  assert.equal(summary.clutchWinsTotal, 3);
});

test("buildTelemetryCsv outputs RFC-4180 CSV and neutralizes formula injection", () => {
  const csv = buildTelemetryCsv([
    {
      ts: "2026-12-21T03:00:00Z",
      mode: "duel",
      duration: 60,
      seedCode: "=CMD('bad')",
      bestScore: 4200,
      rank: "S",
      maxCombo: 18,
      accuracyPct: 95,
      clutchWins: 2,
    },
  ]);
  const lines = csv.split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^timestamp,mode,duration_s,seed_code,best_score/);
  assert.ok(lines[1].includes("'=CMD('bad')"), "leading '=' must be escaped with apostrophe");
});
