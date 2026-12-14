# CloudPulse 60

A browser reflex game for esports booths. Visitors play a 60-second round solo, or duel a friend on the same screen and keyboard so the queue moves twice as fast. No install, no account.

**Play:** https://nguyenhuuthang1206-byte.github.io/cloudpulse-60/

## How it plays

- Hit a lane when a signal reaches the catch line. Cyan pulses score 120, gold surges 220, red glitches cost one shield.
- **Solo:** three tactical upgrades at 45 s, 30 s and 15 s remaining (Overclock, Wide Gate, Shield Restore, Tempo Stabilizer).
- **Duel (2 players):** P1 plays `A S D`, P2 plays `J K L`. Both get the same seeded pulse pattern, so the result is pure reflex.
- **Clutch Call:** twice per round the game stops for up to 3 seconds. Left lane goes all-in (2x score for 8 s, more glitches, +600 if you stay clean). Right lane plays safe (+1 shield, +200). No answer counts as safe.
- **Booth operator panel:** `Shift + O` sets the round to 45, 60 or 90 seconds and clears the leaderboard.
- **Idle demo:** after 60 seconds without input the screen plays a demo round; any key returns to the menu.
- Touch screens use the on-screen lane pads. Scores are kept in the browser on the booth device.

## Run and test

Node.js 22 or newer:

```bash
node --test "tests/*.test.mjs"
python -m http.server 8080 --directory docs
```

The game rules live in `docs/engine.js` with no DOM access, so the tests can replay full rounds with a seeded generator: Clutch Call timing and payouts, duel fairness, round-length scaling, a 200-round simulation, and keyboard handling against a simulated page.

## Development

Built and tested in WebStorm; the shared run configuration and project files are in `.idea/`.

## License

MIT, see `LICENSE`.
