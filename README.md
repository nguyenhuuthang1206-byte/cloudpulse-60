# CloudPulse 60 — Event Reflex & Tactical Mini-Game

A fast, zero-install 60-second booth mini-game built for esports event booths and mobile fans. Players catch incoming signal pulses across 3 lanes (`A/S/D`, arrow keys, or direct touch pads), dodge corrupt red glitches, and pick tactical upgrades every 15 seconds to chase an **S-Rank** score on the booth leaderboard.

## Highlights

- **60-Second Booth Loop:** Instant restart (`Space` or one tap), clear 4-phase difficulty ramp, and local Top-10 booth leaderboard with shareable score cards.
- **Tactical Upgrades:** Every 15 seconds (45s / 30s / 15s remaining), pick between two perks (*Overclock +0.5x*, *Wide Gate +35%*, *Shield Restore*, *Tempo Stabilizer*).
- **100% Original Assets & Zero External Audio Files:** Crisp HiDPI HTML5 Canvas rendering and real-time synthesized Web Audio feedback with mute toggle.
- **Deterministic Core + Automated Tests:** Pure game engine (`docs/engine.js`) separated from Canvas rendering (`docs/main.js`), verified with unit tests and a 200-round stress simulation.

## Run & Test Locally

Requires Node.js 22+:

```bash
# Run unit tests + 200-round simulation stress test
node --test "tests/*.test.mjs"

# Serve docs/ locally (e.g. with Python or any static server)
python -m http.server 8080 --directory docs
```

## License

MIT — see `LICENSE`.
