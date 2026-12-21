# CloudPulse 60

A zero-install browser reflex game engineered for live esports event booths. Visitors play a 60-second solo run or duel a friend head-to-head on a single screen and keyboard—doubling booth throughput without accounts, downloads, or external servers.

**Play Live:** https://nguyenhuuthang1206-byte.github.io/cloudpulse-60/

## Why it fits a live esports booth

- **Queue throughput:** Two-player **Duel** mode runs two fans simultaneously on one screen (`P1: A S D`, `P2: J K L`). With 60 s rounds (or 45 s during peak hours via the Operator Panel), a single kiosk handles up to **90–120 fans per hour**.
- **Deterministic fairness:** Both Duel players—and anyone opening a **Challenge Link** (`?seed=CP-XXXXXX&mode=solo|duel`)—receive the exact same `mulberry32` seeded pulse sequence.
- **High-stakes spectator moments:** Twice per round, **Clutch Call** freezes the clock for up to 3 seconds. Go **All-In** (2× score for 8 s, extra glitches, `+600` clean bonus) or **Play Safe** (`+1` shield, `+200`).
- **Take-home sharing:** At round end, fans can download a **1080×600 PNG Booth Score Card** with their rank, score, combo, accuracy, and pattern seed, or copy a seeded **Challenge Link** for friends.
- **Zero-backend booth telemetry:** Staff press `Shift + O` to adjust round length (`45 s / 60 s / 90 s`), inspect live booth run counts and player totals, export an RFC-4180 **CSV telemetry report** (with formula-injection escaping), or clear the local leaderboard.

## How it plays

- Hit a lane when a signal reaches the catch line: **Pulse** (`+120`), **Surge** (`+220`), **Glitch** (`-1` shield).
- **Solo:** Three tactical upgrades at 45 s, 30 s, and 15 s remaining (*Overclock*, *Wide Gate*, *Shield Restore*, *Tempo Stabilizer*).
- **Duel (2 players):** `P1` uses `A S D`, `P2` uses `J K L`. Identical pulse stream, pure reflex.
- **Touch screens:** Tap the on-screen lane pads directly.
- **Idle attract mode:** After 60 seconds without input (while on the menu), an autopilot plays a live demo round until any key or tap interrupts it.

## Architecture

```text
docs/
├── engine.js     # Pure deterministic game rules, mulberry32 RNG, seed codes, telemetry CSV (zero DOM)
├── main.js       # Canvas 2D renderer, input routing, PNG score card generator, operator panel
├── audio.js      # Zero-asset WebAudio synthesizer (mute toggle supported)
├── style.css     # Responsive layout (desktop 1440px + mobile 390px), focus-visible, reduced-motion
├── favicon.svg   # Vector icon
└── index.html    # Static entry point (served directly by GitHub Pages)
tests/
├── engine.test.mjs           # Core scoring, upgrades, leaderboard, 200-round stress simulation
├── modes.test.mjs            # Clutch Call timing/payouts, Duel seed parity, autopilot stability
├── browser-controls.test.mjs # Keyboard focus isolation, operator panel, idle demo timing
└── booth-features.test.mjs   # Seed code round-trip, URL challenge replay, telemetry & CSV escaping
```

## Run and test

Requires Node.js 22+ (no third-party runtime dependencies):

```bash
node --test "tests/*.test.mjs"
python -m http.server 8080 --directory docs
```

Open `http://127.0.0.1:8080/` (or test a seeded challenge directly via `http://127.0.0.1:8080/?seed=CP-0C1U9D&mode=solo`).

## Development & IP compliance

- Configured as a **WebStorm** project (`.idea/`).
- Uses 100% original visual assets, WebAudio synthesis, and game mechanics with zero third-party or Riot Games IP.

## Known limitations

- **Local-only leaderboard & telemetry:** Scores and run logs are stored in the kiosk browser's `localStorage`. Multi-kiosk global leaderboards would require an optional sync backend.
- **Audio unlock:** Browsers require one user gesture (key press or tap) before WebAudio initializes.

## License

MIT — see `LICENSE`.
