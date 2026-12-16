# CentiPong — Software Requirements & Test Plan

## 1. Overview
**CentiPong** is a self-contained, single-page `.html` 1980s arcade game combining **Atari Centipede** and **Pong**. Players control a bottom-mounted neon paddle equipped with a laser cannon, splitting descending centipedes into Pong-bouncing eggs, deflecting and cracking eggs with the paddle, and blasting cracked eggs before they hatch or centipede segments breach the paddle row.

---

## 2. Functional & Non-Functional Requirements

| ID | Category | Requirement |
|---|---|---|
| **REQ-01** | Architecture | Delivered as a single self-contained HTML file (`centipong.html`) with all CSS, Canvas rendering, game engine logic, and Web Audio synthesis embedded (zero external runtime dependencies). |
| **REQ-02** | Visuals / 1980s Arcade | Authentic 1980s CRT arcade presentation: dark cabinet bezel, neon phosphor palette, toggleable CRT scanlines & vignette, retro HUD (Score, High Score persisted in `localStorage`, Wave, Lives), animated centipede segments with glowing eyes/legs, color-coded eggs, fracture visuals for cracked eggs, and particle bursts. |
| **REQ-03** | Initial State & Escalating Waves | Game begins on Wave 1 with `3` lives, `1` centipede of `10` segments, `0` eggs, and `0` score. Clearing a wave enters a Wave Clear (Win) state; continuing starts Wave `N + 1` with escalated difficulty (faster centipede speed and `+2` starting segments per wave, capped at `20`). |
| **REQ-04** | Centipede Movement | Centipede segments traverse horizontally back and forth across the playfield. Upon hitting the left or right wall, the centipede reverses horizontal direction and descends by `0.5` row units (classic Atari Centipede half-row bounce behavior), with trailing segments following the head's path. |
| **REQ-05** | Centipede Splitting | When a bullet hits segment `i` of a centipede of length `N`: (1) segment `i` itself converts into an intact egg with a changed color and randomized Pong trajectory; (2) the front portion (`0 .. i-1`) continues in the original direction if length `>= 2`; (3) the tail portion (`i+1 .. N-1`) reverses direction if length `>= 2`. |
| **REQ-06** | Single-Segment Egg Conversion | Whenever splitting a centipede would produce a front or tail piece of length `1`, that single segment is immediately converted into an intact egg (changed color, randomized Pong trajectory) instead of forming a 1-segment centipede. |
| **REQ-07** | Egg Pong Physics | Eggs move continuously across the playfield and bounce elastically off the left, right, and top walls like a Pong ball. |
| **REQ-08** | Egg Hatching (No Life Lost) | When an egg crosses the bottom boundary, the player does **not** lose a life. The egg wraps to the top of the playfield and hatches into a new `3`-segment centipede. |
| **REQ-09** | Paddle Bounce & Egg Cracking | Colliding an egg with the player's paddle bounces the egg upward Pong-style (with horizontal angle influenced by paddle hit offset). Upon paddle hit, an intact egg becomes **cracked** and visually renders crack/fracture lines and a distinct cracked color/glow. |
| **REQ-10** | Destroying Cracked Eggs | Uncracked (intact) eggs cannot be destroyed by bullets. When a bullet hits a **cracked** egg, the egg is destroyed, awarding score and spawning shatter particles. |
| **REQ-11** | Centipede Reaching Paddle Row | When a centipede segment reaches the paddle row, the player loses `1` life and that segment is removed from play. |
| **REQ-12** | Win & Lose Conditions | **Win (Wave Clear):** Total active centipede segments `=== 0` AND total active eggs `=== 0` while `lives > 0`. **Lose (Game Over):** `lives <= 0`, transitioning immediately to Game Over. |
| **REQ-13** | Dual Controls | Supports both **Keyboard** (`ArrowLeft`/`ArrowRight` or `A`/`D` to move, `Space`/`ArrowUp`/`W` to fire, `P`/`Escape` to pause, `M` to mute, `C` to toggle CRT) and **Mouse/Touch** (pointer move to position paddle, click/tap to fire). |
| **REQ-14** | Synthesized Arcade Audio | Web Audio API synthesized 1980s SFX (laser, split/egg spawn, pong bounce, egg crack, egg shatter, egg hatch, life lost, wave clear, game over) with mute toggle and graceful fallback when audio is unavailable. |
| **REQ-15** | Version Selector & Marquee Layout | `1984 ARCADE EDITION` is centered directly underneath `CENTIPONG`, and the `VERSION` dropdown sits neatly to its right (left-aligned in the marquee header) allowing seamless live switching between `Vector Grid` and `Arcade Neon` without resetting gameplay state. |
| **REQ-16** | 2D Vector Grid Edition | Inspired by Asteroids / Tank Command vector CRT monitors and the deep-indigo / hot-magenta glow / electric-cyan grid color palette, rendered strictly in 2D: glowing cyan wireframe grid, magenta-violet horizon bloom, hollow polygonal wireframe centipede segments with vector legs/antennae, rotating wireframe polygon eggs, fractured vector cracked eggs with targeting brackets, angular vector ship-paddle, and exploding vector line-shards. |
| **REQ-17** | Mouse Pointer Lock | Clicking Start or clicking the playfield during active gameplay engages the browser Pointer Lock API (`requestPointerLock`) so the mouse cannot leave the active playing field, steering the paddle via clamped relative `movementX` deltas. Pointer lock releases via `Esc` or automatically on `game_over`, `wave_clear`, or `paused`. |

---

## 3. Test Plan

### 3.1 Automated Engine Verification Suite (`Node.js`)
The core game logic is encapsulated in `CentiPongEngine` inside `centipong.html` and tested deterministically against every functional requirement:

| Test ID | Covers | Scenario & Expected Pass Criteria |
|---|---|---|
| **TC-01** | REQ-03 | Fresh game starts on Wave 1 with `lives === 3`, `1` centipede of `10` segments, `0` eggs, `score === 0`, status `'playing'`. |
| **TC-02** | REQ-04 | Centipede moving right hits right wall → reverses direction to left (`dir === -1`) and descends by exactly `0.5 * ROW_HEIGHT` units. Repeat at left wall → reverses to right (`dir === 1`) and descends another `0.5 * ROW_HEIGHT`. |
| **TC-03** | REQ-05 | Bullet hits middle segment (index `4`) of a `10`-segment centipede → hit segment becomes an egg (changed color, non-zero velocity), front `4`-segment centipede continues in original direction, tail `5`-segment centipede reverses direction. |
| **TC-04** | REQ-05, REQ-06 | Bullet hits index `1` of a `5`-segment centipede → hit segment `1` becomes an egg, 1-segment front (`[0]`) also converts to an egg (no 1-segment centipede created), tail `3`-segment centipede reverses direction. |
| **TC-05** | REQ-06 | Bullet hits middle segment (index `1`) of a `3`-segment centipede → all 3 segments convert into `3` eggs and `0` centipedes remain. |
| **TC-06** | REQ-06 | Bullet hits either segment of a `2`-segment centipede → both segments convert into `2` eggs and `0` centipedes remain. |
| **TC-07** | REQ-07 | Egg moving into left, right, and top walls reverses velocity on the appropriate axis and stays inside playfield bounds. |
| **TC-08** | REQ-08 | Egg exits bottom boundary → `lives` remains unchanged, egg is removed, and a new `3`-segment centipede spawns at the top of the playfield. |
| **TC-09** | REQ-09 | Intact egg (`cracked === false`) hits paddle → vertical velocity reverses upward (`vy < 0`) and `egg.cracked` becomes `true`. |
| **TC-10** | REQ-10 | Bullet hits an **intact** (`cracked === false`) egg → egg is NOT destroyed. |
| **TC-11** | REQ-10 | Bullet hits a **cracked** (`cracked === true`) egg → egg IS destroyed, bullet is consumed, and `score` increases. |
| **TC-12** | REQ-11 | Centipede segment reaches paddle row → `lives` decrements by `1` and that segment is removed from play. |
| **TC-13** | REQ-12 | Destroying the last remaining segment/egg while `lives > 0` transitions game status to `'wave_clear'` (Win). |
| **TC-14** | REQ-03, REQ-12 | Calling `nextWave()` from `'wave_clear'` increments `wave` to `2`, spawns a longer (`12`-segment) and faster centipede, and preserves `score` and `lives`. |
| **TC-15** | REQ-12 | Losing the final life (`lives` reaches `0`) transitions game status to `'game_over'`. |
| **TC-16** | REQ-13 | Paddle movement via keyboard velocity and pointer X coordinate clamps cleanly within playfield walls, and firing obeys cooldown and spawns upward bullets. |

### 3.2 Live Browser & Visual Verification
- Open `centipong.html` in a real browser environment.
- Confirm zero console errors or uncaught exceptions.
- Verify 1980s arcade aesthetic, CRT scanlines, HUD rendering, attract screen, active gameplay, keyboard/mouse controls, and toggle buttons (Sound, CRT, Pause).
- Inspect rendered screenshots to verify visual polish and readability.
