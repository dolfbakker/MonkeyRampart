# Monkey Rampart (2P Local Web Prototype)

A tiny HTML5 Canvas skeleton for a two-players-one-keyboard game inspired by Rampart, re-themed for banana farms and monkeys. This is a foundation you can iterate on: grid placement, two cursors, and phase timers.

## How to run
- Option 1: Double-click `index.html` to open in your browser.
- Option 2 (recommended for future assets): Serve the folder with any static server (e.g., VS Code Live Server). No build step required.

## Controls
- Player 1: Move `WASD`, Rotate `Q/E`, Next Piece `R`, Place `F`.
- Player 2: Move `Arrow Keys`, Rotate `/` and `.`, Next Piece `'`, Place `;`.

## What’s implemented
- Larger 33×28 grid (~3× the area) centered in 900×600 canvas.
- Two tropical islands split by a meandering river (water is unbuildable/uncrossable).
- Two independent cursors with ghost placement and collision.
- Simple wall pieces and rotation.
- Phase loop: BUILD → COMBAT → REPAIR with timers visible.
- Placeholder “damage” in COMBAT (random tiles removed) so you can see the loop cycle.

## Next steps (good first additions)
- Enclosed “huts” detection to award bananas and validate progression.
- Defender placement during BUILD and auto-fire in COMBAT.
- Basic enemies marching on lanes toward huts.
- Banana currency, shop UI, and upgrades.
- Key remapping and optional Gamepad support.

## Notes
- The prototype avoids heavy simultaneous key combos to reduce keyboard ghosting issues.
- Everything is plain HTML/JS/CSS—no dependencies.
