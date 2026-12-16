# CENTIPONG — 1984 Arcade Edition

**Play Live:** https://dhuovinen.github.io/centi-pong/

**CentiPong** is a self-contained, single-page HTML5 arcade game that mashes up **Atari Centipede** and **Pong** with two live-switchable 1980s visual editions, synthesized Web Audio arcade SFX, CRT scanlines, and escalating waves — zero external dependencies required.

---

## Promo Video

Watch the 27-second feature & gameplay trailer on YouTube (with synthwave soundtrack, synced arcade SFX, and Cartesia narration):

[![Watch CentiPong Promo Video on YouTube](https://img.youtube.com/vi/TIcHtZQe588/maxresdefault.jpg)](https://youtu.be/TIcHtZQe588)

**Watch on YouTube:** https://youtu.be/TIcHtZQe588

---

## Screenshots

| Vector Grid — Title & Legend | Vector Grid — Live Gameplay | Arcade Neon — Live Gameplay |
| :---: | :---: | :---: |
| ![CentiPong Vector Grid Title](screenshots/vector-title.png) | ![CentiPong Vector Grid Gameplay](screenshots/vector-gameplay.png) | ![CentiPong Arcade Neon Gameplay](screenshots/neon-gameplay.png) |

---

## Two Switchable 1980s Visual Editions

Use the **`VERSION`** selector in the top-right marquee (or press **`V`**) to switch visual styles live mid-game without losing your score or wave:

1. **Vector Grid** *(Default)* — Inspired by classic 2D vector CRT arcade cabinets (**Asteroids**, **Battlezone / Tank Command**) with a cosmic indigo sky, hot-magenta horizon glow, electric-cyan 2D wireframe grid, hollow hexagonal centipede segments, rotating polygon eggs, 4-corner targeting brackets on cracked eggs, and exploding vector line-shards.
2. **Arcade Neon** — Classic 1984 glowing raster CRT cabinet with neon-lime segmented centipedes, glossy color-shifting eggs, and phosphor bloom.

---

## Gameplay Mechanics

- **Classic Centipede Movement**: Centipedes traverse horizontally across the playfield; on each wall bounce they reverse direction and drop **0.5 row units** (classic Atari Centipede behavior).
- **Dynamic Splitting**: Shooting any segment splits the centipede:
  - The hit segment immediately converts into an **intact Pong-bouncing egg** (color-shifted with a randomized diagonal trajectory).
  - The front portion continues in its original direction (`length >= 2`).
  - The tail portion reverses direction (`length >= 2`).
  - Any split remainder of length `1` immediately converts into an intact egg as well.
- **Pong Deflection & Egg Cracking**:
  - Intact eggs bounce elastically off the left, right, and top walls and **deflect laser shots**.
  - Bounce an intact egg off your bottom paddle Pong-style to **crack** it (displaying glowing fracture lines and targeting brackets).
  - Once **cracked**, shoot the egg with your laser cannon to shatter it for `+150` points.
- **Egg Wrapping & Hatching**: Missed eggs that cross the bottom edge cost **no life** — instead, they wrap to the top of the screen and hatch a new **3-segment centipede**.
- **Lives, Waves, Win & Lose**:
  - Start with **3 lives**; centipede segments reaching the paddle breach line deduct 1 life and are removed from play.
  - **Wave Clear (Win)**: Destroy all centipede segments and eggs to clear the wave and advance to escalating waves (faster speed + longer centipedes).
  - **Game Over (Lose)**: Lives reach `0`. High scores persist automatically in `localStorage`.

---

## Controls

| Action | Keyboard | Mouse / Touch |
| --- | --- | --- |
| Move Paddle | `←` / `→` or `A` / `D` | Move mouse (auto-locks to playfield during play) / touch drag |
| Fire Laser | `Space` / `↑` / `W` | Click / tap canvas |
| Release Mouse Lock | `Esc` | Auto-releases on Game Over / Wave Clear / Pause |
| Pause / Resume | `P` or `Esc` | `PAUSE` button |
| Toggle SFX | `M` | `SFX` button |
| Toggle CRT Scanlines | `C` | `CRT` button |
| Switch Visual Version | `V` | Top-right `VERSION` dropdown |

---

## Quick Start

No build step or server is required — simply open [`index.html`](./index.html) (or [`centipong.html`](./centipong.html)) in any modern browser:

```bash
open index.html
```

Or serve locally:

```bash
python3 -m http.server 8000
# Open http://127.0.0.1:8000/
```

---

## Requirements & Automated Tests

The full functional specification and test plan are documented in [`centipong-requirements.md`](./centipong-requirements.md). Run the 17-case deterministic engine test suite with Node.js:

```bash
node tests/test-centipong.mjs
```

---

## License

This project is licensed under the [MIT License](./LICENSE).
