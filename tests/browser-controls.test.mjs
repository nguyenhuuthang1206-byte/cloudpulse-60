import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";
import * as engine from "../docs/engine.js";

const main = readFileSync(new URL("../docs/main.js", import.meta.url), "utf8")
  .replace(/^import\s+[\s\S]*?from "\.\/engine\.js";\s*/, "")
  .replace('import { SoundSynth } from "./audio.js";', "");

function booth() {
  const elements = new Map();
  const windowEvents = new Map();
  const document = {};
  let now = 0;
  let frame;
  const noop = () => {};
  const context2D = new Proxy({}, { get: (object, key) => object[key] ?? noop });

  function makeElement(tagName, hidden = false) {
    const classes = new Set();
    const events = new Map();
    return {
      tagName, hidden, style: {}, textContent: "", children: [],
      classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) },
      set innerHTML(value) { if (value === "") this.children = []; },
      appendChild(child) { this.children.push(child); },
      contains(child) { return this.children.includes(child); },
      closest(selector) { return selector.split(", ").includes(tagName.toLowerCase()) ? this : null; },
      focus() { document.activeElement = this; },
      getContext: () => context2D,
      setAttribute: noop,
      addEventListener: (event, callback) => events.set(event, callback),
      click() { this.focus(); events.get("click")(); },
    };
  }

  document.getElementById = id => {
    if (!elements.has(id)) {
      const tag = id === "game-canvas" ? "CANVAS" : id === "op-duration" ? "SELECT"
        : id === "player-name" ? "INPUT" : /^(btn-|op-close)/.test(id) ? "BUTTON" : "DIV";
      elements.set(id, makeElement(tag, ["operator-panel", "overlay-upgrade", "overlay-gameover", "demo-badge"].includes(id)));
    }
    return elements.get(id);
  };
  document.createElement = tag => makeElement(tag.toUpperCase());
  document.activeElement = makeElement("BODY");
  document.getElementById("operator-panel").appendChild(document.getElementById("op-close"));
  document.getElementById("operator-panel").appendChild(document.getElementById("op-duration"));
  class SoundSynth {
    ensure() {}
    playHit() {}
    playGlitch() {}
    playWhiff() {}
    playUpgrade() {}
    playGameOver() {}
  }
  const context = createContext({
    ...engine, document, SoundSynth,
    window: { addEventListener: (event, callback) => windowEvents.set(event, callback) },
    localStorage: { getItem: () => null, setItem: noop },
    performance: { now: () => now },
    requestAnimationFrame: callback => { frame = callback; },
    setTimeout: noop,
  });
  runInContext(main, context, { filename: "docs/main.js" });

  return {
    get: document.getElementById,
    focused: () => document.activeElement,
    run: code => runInContext(code, context),
    tick(ms) { now += ms; frame(now); },
    key(key, options = {}) {
      const event = {
        key, target: document.activeElement, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        ...options,
      };
      windowEvents.get("keydown")(event);
      return event.defaultPrevented;
    },
  };
}

test("native controls keep their keys and a clicked duel accepts both keyboard layouts", () => {
  const app = booth();
  app.get("btn-duel").focus();
  assert.equal(app.key(" "), false);
  assert.equal(app.get("overlay-start").hidden, false);
  app.get("btn-duel").click();
  assert.equal(app.focused(), app.get("game-canvas"));
  const lanes = app.get("lane-bar").children;
  assert.equal(lanes.length, 6);
  [..."asdjkl"].forEach((key, index) => {
    assert.equal(app.key(key), true);
    assert.equal(lanes[index].classList.contains("pressed"), true);
  });
  app.get("btn-mute").click();
  assert.equal(app.focused(), app.get("game-canvas"));
  assert.equal(app.key("j", { isComposing: true }), false);
});

test("demo waits 60 seconds and leaves the operator settings accessible", () => {
  const app = booth();
  app.tick(59000);
  assert.equal(app.get("demo-badge").hidden, true);
  app.key("O", { shiftKey: true });
  const select = app.get("op-duration");
  select.focus();
  assert.equal(app.key("2"), false);
  app.tick(61000);
  assert.equal(app.get("demo-badge").hidden, true);
  assert.equal(app.get("operator-panel").hidden, false);
  assert.equal(app.key("Escape"), true);
  assert.equal(app.focused(), app.get("game-canvas"));
  app.tick(59999);
  assert.equal(app.get("demo-badge").hidden, true);
  app.tick(1);
  assert.equal(app.get("demo-badge").hidden, false);
  app.key("w");
  assert.equal(app.get("demo-badge").hidden, true);
});

test("results stay available until replay or return to the menu", () => {
  const app = booth();
  app.get("btn-solo").click();
  app.run('players[0].engine.state = "gameover"; finishRound()');
  app.tick(61000);
  assert.equal(app.get("overlay-gameover").hidden, false);
  assert.equal(app.get("demo-badge").hidden, true);
  app.get("player-name").focus();
  assert.equal(app.key(" "), false);
  app.tick(61000);
  assert.equal(app.get("overlay-gameover").hidden, false);
  assert.equal(app.get("demo-badge").hidden, true);
  app.get("btn-play-again").click();
  assert.equal(app.get("overlay-gameover").hidden, true);
  assert.equal(app.focused(), app.get("game-canvas"));
  app.run('players[0].engine.state = "gameover"; finishRound()');
  app.get("btn-back-to-menu").click();
  assert.equal(app.get("overlay-start").hidden, false);
  assert.equal(app.get("overlay-gameover").hidden, true);
  app.tick(60000);
  assert.equal(app.get("demo-badge").hidden, false);
});
