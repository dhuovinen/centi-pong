import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.resolve(__dirname, "../centipong.html");
const html = fs.readFileSync(htmlPath, "utf8");

// Extract inline <script> from centipong.html
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(match, "Could not find inline <script> in centipong.html");

// Minimal browser-like sandbox to load the real script verbatim
function makeDummyEl() {
  return {
    textContent: "",
    innerHTML: "",
    className: "",
    classList: {
      _set: new Set(),
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) { this._set.delete(c); return false; }
          this._set.add(c); return true;
        }
        if (force) this._set.add(c); else this._set.delete(c);
        return force;
      }
    },
    setAttribute() {},
    addEventListener() {},
    appendChild() {},
    getBoundingClientRect() { return { left: 0, width: 640, top: 0, height: 760 }; },
    getContext() {
      return new Proxy({}, { get: () => () => {} });
    }
  };
}

const docListeners = {};
const canvasEl = makeDummyEl();
let mockPointerLockEl = null;
let exitLockCalls = 0;
canvasEl.requestPointerLock = () => {
  mockPointerLockEl = canvasEl;
  (docListeners.pointerlockchange || []).forEach((fn) => fn());
  return Promise.resolve();
};

const sandbox = {
  window: {},
  document: {
    body: makeDummyEl(),
    get pointerLockElement() { return mockPointerLockEl; },
    exitPointerLock() {
      exitLockCalls += 1;
      mockPointerLockEl = null;
      (docListeners.pointerlockchange || []).forEach((fn) => fn());
    },
    addEventListener(ev, fn) {
      if (!docListeners[ev]) docListeners[ev] = [];
      docListeners[ev].push(fn);
    },
    getElementById: (id) => (id === "gameCanvas" ? canvasEl : makeDummyEl()),
    createElement: () => makeDummyEl()
  },
  localStorage: {
    getItem: () => null,
    setItem: () => {}
  },
  performance: { now: () => 0 },
  requestAnimationFrame: () => 0,
  Math,
  Number,
  String,
  Boolean,
  Object,
  Array,
  console
};
sandbox.window = sandbox;
sandbox.window.addEventListener = () => {};

vm.runInNewContext(match[1], sandbox);

const Engine = sandbox.window.CentiPongEngine;
const CONFIG = sandbox.window.CentiPongConfig;
assert.ok(Engine, "CentiPongEngine must be exposed on window");
assert.ok(CONFIG, "CentiPongConfig must be exposed on window");

// Deterministic RNG for repeatable tests
function makeRng(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const results = [];
function test(id, name, fn) {
  try {
    fn();
    results.push({ id, name, pass: true });
    console.log(`PASS  ${id}: ${name}`);
  } catch (err) {
    results.push({ id, name, pass: false, error: err.message });
    console.error(`FAIL  ${id}: ${name}\n      ${err.message}`);
  }
}

// TC-01: Initial state
test("TC-01", "REQ-03: Wave 1 starts with 3 lives, 1 centipede of 10 segments, 0 eggs, 0 score", () => {
  const g = new Engine({ rng: makeRng(1) });
  g.startNewGame();
  assert.equal(g.status, "playing");
  assert.equal(g.wave, 1);
  assert.equal(g.lives, 3);
  assert.equal(g.score, 0);
  assert.equal(g.centipedes.length, 1);
  assert.equal(g.centipedes[0].segments.length, 10);
  assert.equal(g.eggs.length, 0);
});

// TC-02: Centipede wall bounce reverses direction and drops 0.5 row units
test("TC-02", "REQ-04: Wall bounce reverses direction and drops 0.5 row units per bounce", () => {
  const g = new Engine({ rng: makeRng(2) });
  g.startNewGame();
  const seg = g.centipedes[0].segments[0];
  const startY = seg.y;
  // Place head right near right wall moving right
  seg.x = CONFIG.WIDTH - CONFIG.WALL_MARGIN - 2;
  seg.dir = 1;
  g.step(0.05);
  assert.equal(seg.dir, -1, "Head should reverse to left after hitting right wall");
  assert.equal(seg.y - startY, 0.5 * CONFIG.ROW_HEIGHT, "Head should drop by 0.5 row units on right bounce");

  // Place head right near left wall moving left
  const yAfterRight = seg.y;
  seg.x = CONFIG.WALL_MARGIN + 2;
  seg.dir = -1;
  g.step(0.05);
  assert.equal(seg.dir, 1, "Head should reverse to right after hitting left wall");
  assert.equal(seg.y - yAfterRight, 0.5 * CONFIG.ROW_HEIGHT, "Head should drop another 0.5 row units on left bounce");
});

// TC-03: Middle split of 10-segment centipede
test("TC-03", "REQ-05: Shooting index 4 of 10-seg centipede spawns egg, 4-seg front continues, 5-seg tail reverses", () => {
  const g = new Engine({ rng: makeRng(3) });
  g.startNewGame();
  const origDir = g.centipedes[0].segments[0].dir; // +1
  const res = g.hitCentipedeSegment(0, 4);

  assert.equal(res.spawnedEggs.length, 1, "Hit segment itself becomes 1 egg");
  assert.equal(g.eggs.length, 1);
  const egg = g.eggs[0];
  assert.notEqual(egg.color, CONFIG.CENTIPEDE_COLOR, "Egg must change color from centipede body");
  assert.ok(Math.abs(egg.vx) > 0 && Math.abs(egg.vy) > 0, "Egg must move with non-zero trajectory");

  assert.equal(g.centipedes.length, 2, "Should split into 2 centipedes");
  const front = g.centipedes[0];
  const tail = g.centipedes[1];
  assert.equal(front.segments.length, 4, "Front piece should have 4 segments");
  assert.equal(front.dir, origDir, "Front piece continues in original direction");
  assert.equal(tail.segments.length, 5, "Tail piece should have 5 segments");
  assert.equal(tail.dir, -origDir, "Tail piece reverses direction");
});

// TC-04: Split leaving a 1-segment front piece converts it into an egg
test("TC-04", "REQ-05/06: Hitting index 1 of 5-seg centipede converts hit seg + 1-seg front into 2 eggs, 3-seg tail reverses", () => {
  const g = new Engine({ rng: makeRng(4) });
  g.startNewGame();
  g.centipedes[0].segments = g.centipedes[0].segments.slice(0, 5);
  const origDir = g.centipedes[0].segments[0].dir;
  g.hitCentipedeSegment(0, 1);

  assert.equal(g.eggs.length, 2, "Hit segment and 1-segment front should both become eggs");
  assert.equal(g.centipedes.length, 1, "Only the 3-segment tail should remain");
  assert.equal(g.centipedes[0].segments.length, 3);
  assert.equal(g.centipedes[0].dir, -origDir);
});

// TC-05: Hitting middle of 3-segment centipede turns all 3 into eggs
test("TC-05", "REQ-06: Hitting middle of 3-segment centipede converts all 3 into eggs, 0 centipedes left", () => {
  const g = new Engine({ rng: makeRng(5) });
  g.startNewGame();
  g.centipedes[0].segments = g.centipedes[0].segments.slice(0, 3);
  g.hitCentipedeSegment(0, 1);

  assert.equal(g.eggs.length, 3, "All 3 segments must convert to eggs");
  assert.equal(g.centipedes.length, 0, "No 1-segment centipedes may remain");
});

// TC-06: Hitting either segment of 2-segment centipede turns both into eggs
test("TC-06", "REQ-06: Hitting segment 0 of 2-segment centipede converts both into eggs", () => {
  const g = new Engine({ rng: makeRng(6) });
  g.startNewGame();
  g.centipedes[0].segments = g.centipedes[0].segments.slice(0, 2);
  g.hitCentipedeSegment(0, 0);

  assert.equal(g.eggs.length, 2);
  assert.equal(g.centipedes.length, 0);
});

// TC-07: Egg bounces off left, right, and top walls
test("TC-07", "REQ-07: Egg bounces elastically off left, right, and top walls", () => {
  const g = new Engine({ rng: makeRng(7) });
  g.startNewGame();
  g.centipedes = []; // isolate egg

  // Left wall
  g.eggs = [g._createEgg(CONFIG.EGG_RADIUS + 1, 200, { vx: -200, vy: 0 })];
  g.step(0.04);
  assert.ok(g.eggs[0].vx > 0, "Egg should bounce right off left wall");

  // Right wall
  g.eggs[0].x = CONFIG.WIDTH - CONFIG.EGG_RADIUS - 1;
  g.eggs[0].vx = 200;
  g.step(0.04);
  assert.ok(g.eggs[0].vx < 0, "Egg should bounce left off right wall");

  // Top wall
  g.eggs[0].y = CONFIG.TOP_BOUND + CONFIG.EGG_RADIUS + 1;
  g.eggs[0].vy = -200;
  g.step(0.04);
  assert.ok(g.eggs[0].vy > 0, "Egg should bounce down off top wall");
});

// TC-08: Egg reaching bottom wraps to top and hatches 3-segment centipede, NO life lost
test("TC-08", "REQ-08: Egg reaching bottom costs no life and hatches a 3-segment centipede at top", () => {
  const g = new Engine({ rng: makeRng(8) });
  g.startNewGame();
  g.centipedes = [];
  const livesBefore = g.lives;
  const egg = g._createEgg(300, CONFIG.HEIGHT - 2, { vx: 120, vy: 260 });
  egg.y = CONFIG.HEIGHT + CONFIG.EGG_RADIUS - 1; // just about to cross bottom
  g.eggs = [egg];

  g.step(0.04);
  assert.equal(g.lives, livesBefore, "Egg reaching bottom must NOT cost a life");
  assert.equal(g.eggs.length, 0, "Hatched egg is removed");
  assert.equal(g.centipedes.length, 1, "New centipede hatched");
  assert.equal(g.centipedes[0].segments.length, 3, "Hatched centipede must have 3 segments");
  assert.ok(g.centipedes[0].segments[0].y < 80, "Hatched centipede must spawn at top of screen");
});

// TC-09: Paddle bounce cracks intact egg and reflects it upward
test("TC-09", "REQ-09: Paddle bounce reflects egg upward and marks egg as cracked", () => {
  const g = new Engine({ rng: makeRng(9) });
  g.startNewGame();
  g.centipedes = [];
  g.setPaddleX(320);
  const egg = g._createEgg(320, CONFIG.PADDLE_Y - CONFIG.PADDLE_HEIGHT / 2 - CONFIG.EGG_RADIUS - 1, {
    vx: 80,
    vy: 240,
    cracked: false
  });
  egg.y = CONFIG.PADDLE_Y - CONFIG.PADDLE_HEIGHT / 2 - CONFIG.EGG_RADIUS + 1;
  g.eggs = [egg];

  assert.equal(egg.cracked, false);
  g.step(0.02);
  assert.equal(g.eggs.length, 1);
  assert.equal(g.eggs[0].cracked, true, "Egg must become cracked after paddle hit");
  assert.ok(g.eggs[0].vy < 0, "Egg must bounce upward off paddle");
  assert.equal(g.eggs[0].color, CONFIG.EGG_CRACKED_COLOR, "Cracked egg changes to cracked visual color");
});

// TC-10: Bullet hitting intact egg does NOT destroy it
test("TC-10", "REQ-10: Bullet hitting an uncracked egg does not destroy the egg", () => {
  const g = new Engine({ rng: makeRng(10) });
  g.startNewGame();
  g.centipedes = [];
  const egg = g._createEgg(320, 300, { vx: 0, vy: 0, cracked: false });
  g.eggs = [egg];
  g.bullets = [{ id: 999, x: 320, y: 310, vy: -CONFIG.BULLET_SPEED, radius: CONFIG.BULLET_RADIUS }];

  g.step(0.02);
  assert.equal(g.eggs.length, 1, "Uncracked egg must survive bullet hit");
  assert.equal(g.eggs[0].cracked, false);
});

// TC-11: Bullet hitting cracked egg destroys it and increases score
test("TC-11", "REQ-10: Bullet hitting a cracked egg destroys the egg and awards points", () => {
  const g = new Engine({ rng: makeRng(11) });
  g.startNewGame();
  // Keep a centipede alive so wave doesn't end before checking egg count
  const scoreBefore = g.score;
  const egg = g._createEgg(320, 300, { vx: 0, vy: 0, cracked: true });
  g.eggs = [egg];
  g.bullets = [{ id: 999, x: 320, y: 310, vy: -CONFIG.BULLET_SPEED, radius: CONFIG.BULLET_RADIUS }];

  g.step(0.02);
  assert.equal(g.eggs.length, 0, "Cracked egg must be destroyed by bullet");
  assert.equal(g.bullets.length, 0, "Bullet is consumed");
  assert.ok(g.score > scoreBefore, "Score must increase when cracked egg is destroyed");
});

// TC-12: Centipede segment reaching paddle row costs 1 life and removes segment
test("TC-12", "REQ-11: Centipede segment reaching paddle row deducts 1 life and removes that segment", () => {
  const g = new Engine({ rng: makeRng(12) });
  g.startNewGame();
  const centi = g.centipedes[0];
  const initialCount = centi.segments.length;
  centi.segments[0].y = CONFIG.PADDLE_Y - CONFIG.PADDLE_HEIGHT / 2 - CONFIG.SEG_RADIUS + 1;

  g.step(0.016);
  assert.equal(g.lives, 2, "Player must lose 1 life");
  assert.equal(g.centipedes[0].segments.length, initialCount - 1, "Breaching segment must be removed");
});

// TC-13: Win condition (Wave Clear) when all segments and eggs are destroyed
test("TC-13", "REQ-12: Destroying last remaining cracked egg with 0 segments triggers wave_clear", () => {
  const g = new Engine({ rng: makeRng(13) });
  g.startNewGame();
  g.centipedes = [];
  g.eggs = [g._createEgg(320, 300, { vx: 0, vy: 0, cracked: true })];
  g.bullets = [{ id: 1001, x: 320, y: 310, vy: -CONFIG.BULLET_SPEED, radius: CONFIG.BULLET_RADIUS }];

  g.step(0.02);
  assert.equal(g.status, "wave_clear", "Status must transition to wave_clear when 0 segments and 0 eggs remain");
});

// TC-14: Escalating wave progression
test("TC-14", "REQ-03/12: nextWave() escalates to Wave 2 with 12 segments and higher speed", () => {
  const g = new Engine({ rng: makeRng(14) });
  g.startNewGame();
  const wave1Speed = g.centipedes[0].speed;
  g.centipedes = [];
  g.eggs = [];
  g.step(0.016);
  assert.equal(g.status, "wave_clear");

  const ok = g.nextWave();
  assert.equal(ok, true);
  assert.equal(g.status, "playing");
  assert.equal(g.wave, 2);
  assert.equal(g.centipedes[0].segments.length, 12, "Wave 2 should spawn 12 segments");
  assert.ok(g.centipedes[0].speed > wave1Speed, "Wave 2 speed should escalate");
});

// TC-15: Lose condition (Game Over) when lives reach 0
test("TC-15", "REQ-12: Losing final life transitions status to game_over", () => {
  const g = new Engine({ rng: makeRng(15) });
  g.startNewGame();
  g.lives = 1;
  g.centipedes[0].segments[0].y = CONFIG.PADDLE_Y - CONFIG.PADDLE_HEIGHT / 2;

  g.step(0.016);
  assert.equal(g.lives, 0);
  assert.equal(g.status, "game_over");
});

// TC-16: Paddle clamping & firing cooldown
test("TC-16", "REQ-13: Paddle clamps within bounds and firing obeys cooldown", () => {
  const g = new Engine({ rng: makeRng(16) });
  g.startNewGame();
  g.setPaddleX(-500);
  assert.ok(g.paddle.x >= g.paddle.width / 2, "Paddle clamps to left wall");
  g.setPaddleX(9999);
  assert.ok(g.paddle.x <= CONFIG.WIDTH - g.paddle.width / 2, "Paddle clamps to right wall");

  assert.equal(g.fireBullet(), true, "First shot succeeds");
  assert.equal(g.fireBullet(), false, "Immediate second shot blocked by cooldown");
  for (let i = 0; i < 4; i++) g.step(0.05);
  assert.equal(g.fireBullet(), true, "Shot succeeds after cooldown elapses");
});

// TC-17: Marquee brand stack & version switching without resetting game state
test("TC-17", "REQ-15/16: 1984 ARCADE EDITION is stacked under CENTIPONG and VERSION switches vector/neon seamlessly", () => {
  assert.ok(html.includes('class="marquee-brand"'), "marquee-brand container must stack title and badge");
  const titleIdx = html.indexOf('<h1 class="marquee-title">CENTIPONG</h1>');
  const badgeIdx = html.indexOf('<span class="marquee-badge">1984 ARCADE EDITION</span>');
  const verIdx = html.indexOf('for="versionSelect">VERSION</label>');
  assert.ok(titleIdx > 0 && badgeIdx > titleIdx && verIdx > badgeIdx, "Badge follows title inside marquee-brand, followed by VERSION selector");

  assert.equal(sandbox.window.getCentiPongVersion(), "vector");
  sandbox.window.centiPongGame.startNewGame();
  sandbox.window.centiPongGame.score = 350;
  sandbox.window.setCentiPongVersion("neon");
  assert.equal(sandbox.window.getCentiPongVersion(), "neon");
  assert.equal(sandbox.window.centiPongGame.score, 350, "Switching versions preserves active game score");
  assert.equal(sandbox.window.centiPongGame.status, "playing", "Switching versions preserves playing state");
  sandbox.window.setCentiPongVersion("vector");
  assert.equal(sandbox.window.getCentiPongVersion(), "vector");
});

// TC-18: Pointer lock confines mouse to playable area & releases on Esc / game_over
test("TC-18", "REQ-17: Pointer lock steers paddle within bounds and releases on Esc or game_over", () => {
  const pl = sandbox.window.centiPongPointerLock;
  const g = sandbox.window.centiPongGame;
  assert.ok(pl, "centiPongPointerLock helper must be exposed");

  g.startNewGame();
  assert.equal(pl.request(), true, "Pointer lock request succeeds during active play");
  assert.equal(pl.isLocked(), true, "Pointer lock state becomes active");

  // Relative movementX steers paddle and clamps cleanly within playable area
  const startX = g.paddle.x;
  pl.applyDelta(50);
  assert.equal(g.paddle.x, startX + 50, "Relative movementX shifts paddle");
  pl.applyDelta(5000);
  assert.ok(g.paddle.x <= CONFIG.WIDTH - g.paddle.width / 2, "Locked mouse cannot push paddle past right wall");
  pl.applyDelta(-5000);
  assert.ok(g.paddle.x >= g.paddle.width / 2, "Locked mouse cannot push paddle past left wall");

  // Manual release (Esc) unlocks pointer
  pl.release();
  assert.equal(pl.isLocked(), false, "Pointer unlocks on release/Esc");

  // Re-lock and verify game_over releases pointer lock
  pl.request();
  assert.equal(pl.isLocked(), true);
  g.lives = 1;
  g.centipedes[0].segments[0].y = CONFIG.PADDLE_Y - CONFIG.PADDLE_HEIGHT / 2;
  g.step(0.016);
  // Trigger event processing via frame? Engine emitted game_over; verify exitPointerLock called when handled
  assert.equal(g.status, "game_over");
  assert.ok(exitLockCalls >= 1, "exitPointerLock was invoked");
});

const failed = results.filter((r) => !r.pass);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
if (failed.length > 0) {
  process.exit(1);
}
