import assert from "node:assert/strict";
import test from "node:test";
import {
  CloudPulseEngine,
  CATCH_Y,
  CLUTCH_FRACTIONS,
  CLUTCH_RISK_BONUS,
  CLUTCH_RISK_SECONDS,
  autopilotLane,
  mulberry32,
} from "../docs/engine.js";

function runToState(engine, state, maxSteps = 5000) {
  for (let i = 0; i < maxSteps && engine.state !== state && engine.state !== "gameover"; i++) {
    engine.update(0.02);
    if (engine.state === "upgrade" && state !== "upgrade") engine.chooseUpgrade(0);
  }
  return engine.state;
}

test("Clutch Call fires twice per round and freezes the clock while undecided", () => {
  const e = new CloudPulseEngine(mulberry32(7));
  e.start();
  assert.equal(runToState(e, "clutch"), "clutch");
  assert.ok(Math.abs(e.elapsed - CLUTCH_FRACTIONS[0] * e.duration) < 0.05);
  const frozen = e.elapsed;
  e.update(1.0);
  assert.equal(e.elapsed, frozen);
  assert.equal(e.triggerLane(1), null); // middle lane does not answer
  assert.equal(e.state, "clutch");
  e.triggerLane(0);
  assert.equal(e.state, "playing");
  assert.equal(runToState(e, "clutch"), "clutch");
  assert.equal(e.clutchIndex, 2);
});

test("Risk pays a bonus only when no glitch is touched; Safe restores a shield", () => {
  const risk = new CloudPulseEngine(mulberry32(3), { upgrades: false });
  risk.start();
  runToState(risk, "clutch");
  risk.triggerLane(0);
  assert.equal(risk.isRiskActive(), true);
  const multBefore = risk.getMultiplier();
  assert.ok(multBefore >= 2);
  risk.entities = [];
  const scoreBefore = risk.score;
  for (let t = 0; t < CLUTCH_RISK_SECONDS + 0.2; t += 0.02) {
    risk.entities = []; // keep the lanes empty so only the bonus moves the score
    risk.update(0.02);
  }
  assert.equal(risk.isRiskActive(), false);
  assert.equal(risk.clutchWins, 1);
  assert.equal(risk.score - scoreBefore, CLUTCH_RISK_BONUS);

  const dirty = new CloudPulseEngine(mulberry32(3), { upgrades: false });
  dirty.start();
  runToState(dirty, "clutch");
  dirty.triggerLane(0);
  dirty.entities = [{ id: 99, lane: 1, y: CATCH_Y, speed: 0, kind: "glitch", resolved: false }];
  dirty.triggerLane(1);
  for (let t = 0; t < CLUTCH_RISK_SECONDS + 0.2; t += 0.02) { dirty.entities = []; dirty.update(0.02); }
  assert.equal(dirty.clutchWins, 0);

  const safe = new CloudPulseEngine(mulberry32(3), { upgrades: false });
  safe.start();
  safe.shields = 2;
  runToState(safe, "clutch");
  for (let i = 0; i < 40; i++) safe.update(0.1); // no answer within 3 s = Safe (dt is clamped to 0.1)
  assert.equal(safe.state, "playing");
  assert.equal(safe.shields, 3);
});

test("Duel: same seed gives both players the identical pulse pattern", () => {
  const a = new CloudPulseEngine(mulberry32(2026), { upgrades: false });
  const b = new CloudPulseEngine(mulberry32(2026), { upgrades: false });
  a.start();
  b.start();
  for (let i = 0; i < 600; i++) {
    a.update(0.02);
    b.update(0.02);
  }
  assert.deepEqual(a.entities.map((x) => [x.lane, x.kind]), b.entities.map((x) => [x.lane, x.kind]));
});

test("Operator round length scales checkpoints; autopilot clears a full round without NaN", () => {
  const e = new CloudPulseEngine(mulberry32(11), { duration: 45 });
  e.start();
  let upgrades = 0;
  let clutches = 0;
  const bot = mulberry32(5);
  for (let i = 0; i < 6000 && e.state !== "gameover"; i++) {
    if (e.state === "upgrade") { e.chooseUpgrade(1); upgrades += 1; continue; }
    if (e.state === "clutch") clutches += 1;
    const lane = autopilotLane(e, bot);
    if (lane >= 0) e.triggerLane(lane);
    e.update(1 / 60);
  }
  assert.equal(e.state, "gameover");
  assert.equal(upgrades, 3);
  assert.ok(clutches >= 2);
  const s = e.getSummary();
  assert.ok(Number.isFinite(s.score) && s.score > 0);
  assert.ok(s.accuracyPct > 50);
});
