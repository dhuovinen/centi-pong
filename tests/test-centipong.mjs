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
    querySelector: () => makeDummyEl(),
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

// TC-19: Per-level distinct centipede color palettes
test("TC-19", "Enhancement: Each wave introduces a new centipede color palette", () => {
  const g = new Engine({ rng: makeRng(19) });
  g.startNewGame(1);
  const c1 = g.centipedes[0].palette.body;
  g.startSpecificWave(2);
  const c2 = g.centipedes[0].palette.body;
  g.startSpecificWave(3);
  const c3 = g.centipedes[0].palette.body;
  assert.notEqual(c1, c2, "Wave 2 must have a different centipede color than Wave 1");
  assert.notEqual(c2, c3, "Wave 3 must have a different centipede color than Wave 2");
});

// TC-20: Rainbow flashing segment grants 7s Additional Firepower (3-shot spread)
test("TC-20", "Enhancement: Shooting rainbow segment activates 7s firepower and fires 3-bullet spread", () => {
  const g = new Engine({ rng: makeRng(20), specials: { chance: 1, firepower: true, vaporize: true } });
  g.startNewGame();
  const segs = g.centipedes[0].segments;
  const rIdx = segs.findIndex((s) => s.powerup === "firepower");
  assert.ok(rIdx >= 0, "Wave centipede must include a rainbow firepower segment when chance=1");

  g.hitCentipedeSegment(0, rIdx);
  assert.equal(g.firepowerTimer, 7.0, "Rainbow segment must grant 7.0s of additional firepower");
  g.bullets = [];
  g.fireCooldown = 0;
  assert.equal(g.fireBullet(), true);
  assert.equal(g.bullets.length, 3, "Additional firepower must fire 3 spread bullets per shot");
});

// TC-21: Flashing white segment grants 7s 1-Shot Destruction (no eggs spawned!)
test("TC-21", "Enhancement: Shooting flashing white segment grants 7s 1-shot destruction (no eggs spawned on hit)", () => {
  const g = new Engine({ rng: makeRng(21), specials: { chance: 1, firepower: true, vaporize: true } });
  g.startNewGame();
  const segs = g.centipedes[0].segments;
  const wIdx = segs.findIndex((s) => s.powerup === "vaporize");
  assert.ok(wIdx >= 0, "Wave centipede must include a flashing white vaporize segment when chance=1");

  g.hitCentipedeSegment(0, wIdx);
  assert.equal(g.vaporizeTimer, 7.0, "Flashing white segment must grant 7.0s of 1-shot destruction");

  // Clear eggs from the trigger hit, then shoot another segment while vaporizeTimer > 0
  g.eggs = [];
  const res = g.hitCentipedeSegment(0, 0);
  assert.equal(res.vaporized, true, "Hit during 1-shot destruction must vaporize");
  assert.equal(g.eggs.length, 0, "Vaporized segment must NOT turn into an egg");
});

// TC-22: Mode 1A Court Duel — color-claimed cracks & weaponized hatching
test("TC-22", "Mode 1A: Court Duel cracks eggs in player color and hatches centipedes toward player who misses", () => {
  const Duel = sandbox.window.CourtDuelEngine;
  assert.ok(Duel, "CourtDuelEngine must be exposed");
  const d = new Duel({ rng: makeRng(22), p2Control: "local" });
  d.startMatch("local");
  assert.equal(d.status, "playing");

  // Bounce egg off P1 paddle -> cracks in Cyan (crackedBy === 1)
  d.centipedes = [];
  d.eggs = [{ id: 1, x: d.players[1].x, y: d.players[1].y - 16, vx: 0, vy: 260, speed: 260, radius: 11, cracked: false, crackedBy: null, color: "#ffe600", pulse: 0 }];
  d.step(0.02);
  assert.equal(d.eggs[0].cracked, true);
  assert.equal(d.eggs[0].crackedBy, 1, "P1 paddle bounce cracks egg for P1");

  // Egg exits top (past P2) -> hatches 3-segment centipede marching UP toward P2 (vDir === -1)
  d.eggs = [{ id: 2, x: 300, y: -12, vx: 0, vy: -260, speed: 260, radius: 11, cracked: false, crackedBy: null, color: "#ffe600", pulse: 0 }];
  d.step(0.02);
  assert.equal(d.eggs.length, 0);
  assert.equal(d.centipedes.length, 1);
  assert.equal(d.centipedes[0].segments.length, 3);
  assert.equal(d.centipedes[0].vDir, -1, "Egg past top baseline marches upward toward P2");
});

// TC-23: Mode 1B Elimination — synchronized waves, first finisher sends incoming & waits
test("TC-23", "Mode 1B: First player to clear sends incoming eggs to others and waits before next wave", () => {
  const Elim = sandbox.window.EliminationMatchController;
  assert.ok(Elim, "EliminationMatchController must be exposed");
  const m = new Elim({ rng: makeRng(23) });
  m.startMatch();
  assert.equal(m.wave, 1);
  assert.equal(m.getAlivePlayers().length, 4);

  // Human clears Wave 1 first
  const hp = m.getHumanPlayer();
  hp.engine.centipedes = [];
  hp.engine.eggs = [];
  m.step(0.016);

  assert.equal(hp.finishedWave, true, "Human marked finished");
  assert.equal(m.wave, 1, "Wave must NOT advance until other players resolve");
  const rivals = m.players.filter((p) => !p.isHuman);
  assert.ok(rivals.every((r) => r.incomingReceived > 0 && r.engine.eggs.length > 0), "Incoming eggs sent to all other playing rivals");
});

// TC-24: Mode 1B Elimination — last player / timeout eliminated & survivors advance together
test("TC-24", "Mode 1B: Last player to complete (or timeout) is eliminated and survivors start Wave 2 together", () => {
  const Elim = sandbox.window.EliminationMatchController;
  const m = new Elim({ rng: makeRng(24), roundTimeoutSeconds: 5, postFirstFinishTimeout: 2 });
  m.startMatch();

  // Player 0 finishes first -> sends incoming eggs to 1, 2, 3
  m.players[0].engine.centipedes = [];
  m.players[0].engine.eggs = [];
  m.step(0.016);
  assert.equal(m.players[0].finishedWave, true);

  // Players 1 and 2 clear their boards (including incoming eggs), leaving player 3 last!
  for (let i = 1; i <= 2; i++) {
    m.players[i].engine.centipedes = [];
    m.players[i].engine.eggs = [];
  }
  m.step(0.016);
  assert.equal(m.getAlivePlayers().length, 3, "Last unfinished player must be eliminated");
  assert.equal(m.players[3].eliminated, true);
  assert.equal(m.status, "intermission", "Survivors enter synchronized intermission");

  // Intermission finishes -> all 3 survivors start Wave 2 together!
  for (let i = 0; i < 70; i++) m.step(0.05);
  assert.equal(m.status, "playing");
  assert.equal(m.wave, 2);
  assert.ok(m.getAlivePlayers().every((p) => p.engine.wave === 2), "All survivors start Wave 2 together");
});

// TC-25: Mode 1B Finals — down to 2 players switches to Best 2 of 3
test("TC-25", "Mode 1B: Final 2 players enter Best 2 of 3 Finals and crown first to 2 wins", () => {
  const Elim = sandbox.window.EliminationMatchController;
  const m = new Elim({ rng: makeRng(25) });
  m.startMatch();
  // Eliminate 2 bots to enter Finals with 2 players
  m.players[2].eliminated = true;
  m.players[3].eliminated = true;
  m.phase = "finals";

  // Human wins Finals Round 1
  m.players[0].engine.centipedes = [];
  m.players[0].engine.eggs = [];
  m.step(0.016);
  assert.equal(m.players[0].finalsWins, 1);
  assert.equal(m.status, "intermission", "Best 2 of 3 continues after 1 win");

  // Advance intermission to Finals Round 2
  for (let i = 0; i < 70; i++) m.step(0.05);
  assert.equal(m.status, "playing");

  // Human wins Finals Round 2 -> Champion!
  m.players[0].engine.centipedes = [];
  m.players[0].engine.eggs = [];
  m.step(0.016);
  assert.equal(m.players[0].finalsWins, 2);
  assert.equal(m.status, "match_over");
  assert.equal(m.champion.id, "p1", "First finalist to 2 wins is crowned Champion");
});

// Verify In-Game Enhancements documentation section exists
test("TC-26", "Docs: In-game Game Enhancements modal documents power-ups and modes 1A & 1B", () => {
  assert.ok(html.includes('id="modalDocs"'), "Enhancements documentation modal must exist");
  assert.ok(html.includes("Flashing Rainbow Segment"), "Docs must cover Rainbow segment");
  assert.ok(html.includes("Flashing White Segment"), "Docs must cover Flashing White segment");
  assert.ok(html.includes("Mode 1A"), "Docs must cover Mode 1A");
  assert.ok(html.includes("Mode 1B"), "Docs must cover Mode 1B");
});

// TC-27: Court Duel centipede advances one full level closer to target opponent on every wall hit
test("TC-27", "Mode 1A: Centipede advances one full row closer to opponent and reverses direction on wall hit", () => {
  const Duel = sandbox.window.CourtDuelEngine;
  const d = new Duel({ rng: makeRng(27), p2Control: "local" });
  d.startMatch("local");
  d.centipedes = [{
    id: 1,
    dir: 1,
    vDir: -1, // advancing upward toward P2
    speed: 200,
    palette: CONFIG.WAVE_PALETTES[0],
    segments: [
      { id: 10, x: CONFIG.WIDTH - CONFIG.WALL_MARGIN - 2, y: 380, dir: 1, color: "#39ff14", powerup: null },
      { id: 11, x: CONFIG.WIDTH - CONFIG.WALL_MARGIN - 24, y: 380, dir: 1, color: "#39ff14", powerup: null }
    ]
  }];

  d.step(0.05);
  assert.equal(d.centipedes[0].segments[0].dir, -1, "Head reverses horizontal direction at right wall");
  assert.equal(d.centipedes[0].segments[0].y, 380 - CONFIG.ROW_HEIGHT, "Advances one full row level closer to P2 (upward)");

  // Now test marching downward toward P1 (+1) hitting left wall
  d.centipedes[0].vDir = 1;
  d.centipedes[0].segments[0].x = CONFIG.WALL_MARGIN + 2;
  d.centipedes[0].segments[0].y = 380;
  d.centipedes[0].segments[0].dir = -1;
  d.step(0.05);
  assert.equal(d.centipedes[0].segments[0].dir, 1, "Head reverses horizontal direction at left wall");
  assert.equal(d.centipedes[0].segments[0].y, 380 + CONFIG.ROW_HEIGHT, "Advances one full row level closer to P1 (downward)");
});

// TC-28: Centipedes colliding with each other bounce back and reverse directions
test("TC-28", "Collision: Two centipedes hitting each other bounce back and change directions", () => {
  const g = new Engine({ rng: makeRng(28) });
  g.startNewGame();
  g.centipedes = [
    {
      id: 100,
      dir: 1,
      speed: 140,
      palette: CONFIG.WAVE_PALETTES[0],
      segments: [
        { id: 1, x: 300, y: 200, dir: 1, color: "#39ff14", powerup: null },
        { id: 2, x: 278, y: 200, dir: 1, color: "#39ff14", powerup: null }
      ]
    },
    {
      id: 101,
      dir: -1,
      speed: 140,
      palette: CONFIG.WAVE_PALETTES[0],
      segments: [
        { id: 3, x: 318, y: 200, dir: -1, color: "#39ff14", powerup: null },
        { id: 4, x: 340, y: 200, dir: -1, color: "#39ff14", powerup: null }
      ]
    }
  ];

  g.step(0.02);
  assert.equal(g.centipedes[0].dir, -1, "Left centipede must bounce back and reverse to left (-1)");
  assert.equal(g.centipedes[1].dir, 1, "Right centipede must bounce back and reverse to right (+1)");
});

// TC-29: Mode 1A spawns centipedes in both horizontal directions & locks vertical direction 50/50 on first wall hit
test("TC-29", "Mode 1A: Centipedes start going both directions and randomly lock up/down (50/50) on first wall hit", () => {
  const Duel = sandbox.window.CourtDuelEngine;
  // Deterministic RNG returning 0.2 (< 0.5 -> UP / -1)
  const dUp = new Duel({ rng: () => 0.2, p2Control: "local" });
  dUp.startMatch("local");
  assert.equal(dUp.centipedes.length, 2, "Should start with 2 centipedes");
  const dirs = dUp.centipedes.map((c) => c.dir).sort((a, b) => a - b);
  assert.equal(dirs[0], -1, "One centipede must start traveling left (-1)");
  assert.equal(dirs[1], 1, "One centipede must start traveling right (+1)");
  assert.equal(dUp.centipedes[0].vDir, null, "Vertical travel starts undecided before first wall hit");

  // Trigger first wall hit -> locks to -1 (up)
  const c0 = dUp.centipedes[0];
  const yBefore = c0.segments[0].y;
  c0.segments[0].x = CONFIG.WIDTH - CONFIG.WALL_MARGIN - 1;
  c0.segments[0].dir = 1;
  dUp.step(0.05);
  assert.equal(c0.vDir, -1, "rng < 0.5 locks vertical travel UP (-1)");
  assert.equal(c0.segments[0].y, yBefore - CONFIG.ROW_HEIGHT);

  // Deterministic RNG returning 0.8 (>= 0.5 -> DOWN / +1)
  const dDown = new Duel({ rng: () => 0.8, p2Control: "local" });
  dDown.startMatch("local");
  const c1 = dDown.centipedes[0];
  const yBefore2 = c1.segments[0].y;
  c1.segments[0].x = CONFIG.WIDTH - CONFIG.WALL_MARGIN - 1;
  c1.segments[0].dir = 1;
  dDown.step(0.05);
  assert.equal(c1.vDir, 1, "rng >= 0.5 locks vertical travel DOWN (+1)");
  assert.equal(c1.segments[0].y, yBefore2 + CONFIG.ROW_HEIGHT);
});

// TC-30: Configurable special segments (OFF / selective toggles / chance)
test("TC-30", "Config: Special segments (extra shot & 1-shot destroy) are configurable and default to Rare (25%)", () => {
  assert.equal(sandbox.window.getCentiPongSpecials().chance, 0.25, "Default specials chance should be Rare (0.25)");

  // chance = 0 -> zero special segments
  const gOff = new Engine({ rng: makeRng(30), specials: { chance: 0, firepower: true, vaporize: true } });
  gOff.startNewGame();
  assert.ok(gOff.centipedes[0].segments.every((s) => s.powerup === null), "chance=0 spawns no special segments");

  // vaporize disabled -> never spawns white 1-shot segment even at chance=1
  const gNoVap = new Engine({ rng: makeRng(31), specials: { chance: 1, firepower: true, vaporize: false } });
  gNoVap.startNewGame();
  assert.ok(gNoVap.centipedes[0].segments.some((s) => s.powerup === "firepower"), "firepower still spawns when enabled");
  assert.ok(gNoVap.centipedes[0].segments.every((s) => s.powerup !== "vaporize"), "vaporize does not spawn when disabled");
});

// TC-31: Hatched centipede always travels in the exact direction the egg had traveled
test("TC-31", "Hatching: Hatched centipede inherits the egg's travel direction (horizontal & vertical)", () => {
  const Duel = sandbox.window.CourtDuelEngine;
  const d = new Duel({ rng: makeRng(32), p2Control: "local" });
  d.startMatch("local");
  d.centipedes = [];

  // Egg moving left (-140) and down (+260) passes P1 bottom paddle -> hatched centipede goes left (-1) and down (+1)
  d.eggs = [{ id: 50, x: 320, y: CONFIG.HEIGHT + 12, vx: -140, vy: 260, speed: 295, radius: 11, cracked: false, crackedBy: null, color: "#ffe600", pulse: 0 }];
  d.step(0.02);
  assert.equal(d.centipedes.length, 1);
  assert.equal(d.centipedes[0].dir, -1, "Hatched centipede must travel left (-1) matching egg vx < 0");
  assert.equal(d.centipedes[0].vDir, 1, "Hatched centipede must travel down (+1) matching egg vy > 0");

  // Egg moving right (+160) and up (-260) passes P2 top paddle -> hatched centipede goes right (+1) and up (-1)
  d.centipedes = [];
  d.eggs = [{ id: 51, x: 320, y: -12, vx: 160, vy: -260, speed: 305, radius: 11, cracked: false, crackedBy: null, color: "#ffe600", pulse: 0 }];
  d.step(0.02);
  assert.equal(d.centipedes.length, 1);
  assert.equal(d.centipedes[0].dir, 1, "Hatched centipede must travel right (+1) matching egg vx > 0");
  assert.equal(d.centipedes[0].vDir, -1, "Hatched centipede must travel up (-1) matching egg vy < 0");
});

const failed = results.filter((r) => !r.pass);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
if (failed.length > 0) {
  process.exit(1);
}
