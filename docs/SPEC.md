# Randomly Gunk — Game Specification (SPEC)

This spec is the **coordination contract** for all modules. It implements the game
described in `Design.md`. Every module MUST implement exactly the API below —
other modules call these signatures, so they may not change without updating this
document. The visual style is governed by `docs/ART.md`.

> Design.md (source of truth, quoted):
> "A shooting game, which the weapons and the maps are completely random with
> random characters random guns including random abilities, with a Health bar
> that if you get shot, your health is 50 and when you get shot two times you die"

## 1. Concept

**Randomly Gunk** is a top-down single-screen arena shooter. Every run rolls a
completely random loadout: a random character (name, color, shape, perk), a random
gun (name + stats), a random ability, and a random map (obstacles, palette,
pattern). Waves of random gunk creatures attack; they shoot back. The player has a
**health bar starting at 100; every hit taken deals exactly 50 damage; the second
hit kills** (Design.md rule — no perk, item, or difficulty may ever change this).

## 2. Technology rules

- Vanilla HTML5 + CSS + JavaScript (ES2020). **No frameworks, no libraries, no
  build step, no external network requests.** Runs by opening `index.html`.
- One global object per JS file. Load order in `index.html` (all `<script defer>`):
  1. `js/engine.js`    → global `Engine`
  2. `js/randomizer.js`→ global `Randomizer`
  3. `js/entities.js` → global `Entities`
  4. `js/effects.js`  → global `Effects`
  5. `js/world.js`    → global `World` (offscreen map rendering)
  6. `js/controls.js`→ global `Controls` (input interpretation)
  7. `js/game.js`     → global `Game` (orchestrator, written by the lead)
- `Game.init()` is called from `js/game.js` bottom via
  `window.addEventListener('DOMContentLoaded', ...)`; it calls `Engine.init()`
  and `Engine.start()` itself.
- World is a fixed logical arena: **`Engine.W = 960`, `Engine.H = 600`** (world
  coordinates 0..960 × 0..600). Engine scales/letterboxes it to the viewport
  (device-pixel-ratio aware). All gameplay code uses world coordinates only.

## 3. Controls

- **Desktop**: WASD / arrow keys to move, mouse to aim, hold left mouse button
  **or** Space to fire, `E` to use ability, `P` or `Escape` to pause.
- **Touch**: drag anywhere = virtual joystick (move relative to touch origin),
  aim and fire are automatic (auto-aim nearest enemy, auto-fire while playing),
  ability via the HUD ability button.
- Window blur during play auto-pauses.

## 4. Game rules

- Player health = 100. **Every player hit (enemy bullet or enemy contact)
  deals exactly 50.** After a hit the player gets 1.2 s of invulnerability
  (blinking) so a burst cannot double-hit. Health 0 = game over.
- Waves: wave N spawns `min(1 + N, 9)` gunks, entering staggered (0.5 s apart)
  from random edge points at least 260 px from the player. Enemy speed and fire
  rate scale mildly: multiplier `min(1 + (N-1) * 0.06, 1.5)`. Clear all → 2.5 s
  intermission → next wave.
- Score: killing a gunk earns its `points × wave`. Best score persists in
  localStorage key `randomly-gunk-best`.
- Mute persists in localStorage key `randomly-gunk-muted`.
- Restart after game over = **full re-roll**: "Play Again" returns to the menu
  with a fresh preview (new seed, character, gun, ability, map) and the free
  "Reroll" button; the pause overlay can also restart instantly or quit to the
  menu.

## 5. Random content (all generated ONLY through `Randomizer`, seeded per run)

- **Character**: name (syllable-generated), neon color, shape
  (`circle|square|triangle|diamond|star`), perk — one of
  `speed` (+15% move), `firerate` (+25% fire rate), `small` (radius 11 instead
  of 14), `agile` (ability cooldown −25%). Perks NEVER touch health.
- **Gun**: name (syllable-generated), color, `fireRate` 1.8–5.5 shots/s,
  `bulletSpeed` 340–620, `bulletSize` 3.5–8, `bulletCount` 1–3 (3 only when
  fireRate < 3), `spread` 0° for single, 4–10° for multi, `damage` 1–3 (vs
  enemy HP only).
- **Ability** (one of, rolled per run):
  | id | effect | cooldown |
  |---|---|---|
  | `dash` | blink 160 px toward current move direction | 5 s |
  | `shield` | fully invulnerable 2.5 s | 12 s |
  | `slowmo` | world time scale 0.45 for 3 s | 14 s |
  | `ghost` | pass through enemies + bullets 2 s | 10 s |
  | `repel` | pulse: destroy enemy bullets within 180 px, knock enemies back 240 px | 8 s |
- **Map**: palette (bg, floorA, floorB, wall, wallEdge), floor pattern
  (`grid|dots|checkers`), 4–9 axis-aligned obstacle rects (60–200 × 40–160 px,
  inside 40 px margins, ≥ 90 px apart, never overlapping the central clear circle
  radius 170 at world center, never overlapping each other).
- **Enemy (gunk) type**: name, color, shape, hp 2–5, speed 55–95, fireRate
  0.25–0.7 shots/s, bulletSpeed 150–260, points 15–40, preferred distance to
  player 110–220, shoot pattern `aimed|spread3|burst3|ring8`.
  Enemy bullets ALWAYS deal 50 to the player (Design.md).
- **Seed**: short human code like `GK-4F7Q2X`, shown in the menu preview and on
  the game-over screen. A same seed reproduces the same run.

## 6. Module contracts

### 6.1 `Engine` (js/engine.js)

```
Engine.W, Engine.H                  // 960, 600
Engine.state                        // 'menu' | 'playing' | 'paused' | 'gameover'
Engine.timeScale                    // default 1; slowmo sets 0.45
Engine.reducedMotion                // bool, matchMedia prefers-reduced-motion
Engine.input = {
  keys: Set<string>,                // e.code values currently held
  pointer: { x, y, down },          // last pointer in WORLD coords
  hasTouch: bool
}
Engine.init()      // canvas#game-canvas + ctx + resize + input listeners; idempotent; no loop yet
Engine.start()     // requestAnimationFrame loop; each frame: dt = min(elapsed,0.05)*timeScale,
                   // clears canvas, applies letterbox transform (+devicePixelRatio),
                   // then calls window.Game.frame(dt, ctx)
Engine.stop()
Engine.setState(s)  // only if changed; emits 'state:menu' 'state:playing' 'state:paused' 'state:gameover'
Engine.togglePause()// playing<->paused
Engine.on(event, cb) -> unsubscribe fn
Engine.emit(event, data)
Engine.toWorld(sx, sy) -> {x, y}
Engine.utils = {
  clamp(v,a,b), lerp(a,b,t), dist(x1,y1,x2,y2), dist2(x1,y1,x2,y2),
  angleTo(x1,y1,x2,y2), circleCircle(x1,y1,r1,x2,y2,r2),
  circleRect(cx,cy,r,rect), approach(cur, target, step)
}
```
Events emitted: `state:*` (on setState), `key:down` {code}, `pointer:down`
{world coords}, `pointer:up`, `pointer:move`, `resize`, `first-interaction`
(once, first keydown or pointerdown — Effects uses it to unlock audio).
Keyboard: prevent default for arrows/space while `state === 'playing'`.
Pointer listeners attach to the canvas element; convert to world coords.
Auto-pause: on `visibilitychange` hidden, if playing → setState('paused').

### 6.2 `Randomizer` (js/randomizer.js)

```
Randomizer.Rng        // class: new Randomizer.Rng(seed /*string*/)
  .next()              // float [0,1) — deterministic mulberry32 (hash the string seed)
  .range(a, b)         // float in [a,b)
  .int(a, b)           // int in [a,b] inclusive
  .pick(arr)           // random element
  .chance(p)           // true with probability p
  .shuffle(arr)        // new shuffled copy
Randomizer.makeSeed()  // e.g. 'GK-4F7Q2X' — the ONLY place Math.random is allowed
Randomizer.character(rng) -> { name, color, shape, perk: {id, label, desc} }
Randomizer.gun(rng)      -> { name, color, fireRate, bulletSpeed, bulletSize,
                              bulletCount, spread, damage, desc }
Randomizer.ability(rng)   -> { id, name, desc, cooldown }
Randomizer.map(rng)       -> { palette:{bg,floorA,floorB,wall,wallEdge},
                               pattern:'grid'|'dots'|'checkers', obstacles:[{x,y,w,h}] }
Randomizer.enemyType(rng) -> { name, color, shape, radius /*12-20*/, hp, speed,
                               fireRate, bulletSpeed, points, keepDist, pattern }
Randomizer.run(seed?)     -> { seed, rng, character, gun, ability, map }
```
All functions are pure (no side effects, no DOM, no localStorage).

### 6.3 `Entities` (js/entities.js)

```
Entities.moveCircle(ent /* {x,y,radius} */, dx, dy, obstacles) -> {x, y}
  // slides the circle by dx,dy with axis-separated collision vs rects and
  // world bounds (clamps inside [0..Engine.W/H] minus radius)

class Entities.Player:
  constructor(run)      // reads run.character/gun/ability; health=100; pos = world center
    // radius 14 (11 with perk 'small'); speed 215 (+15% perk 'speed')
    // effective fireRate = gun.fireRate (×1.25 perk 'firerate')
    // effective ability cooldown = ability.cooldown (×0.75 perk 'agile')
  pos {x,y}; radius; speed; health; maxHealth; get died() -> bool
  invuln               // seconds of invulnerability remaining (after a hit)
  get abilityReady() -> bool ; abilityCdRemaining // for HUD
  get abilityCdTotal() -> number  // perk-adjusted cooldown, for HUD meters
  get slowmoActive() -> bool ; get ghostActive() -> bool
  repulsePulse         // set true once when 'repel' fires; Game consumes & resets
  update(dt, env)
    // env = { move:{x,y} /*-1..1*/, aim:{x,y}, firing:bool, useAbility:bool,
    //        enemies:[Gunk], obstacles:[rect], spawnBullet(b), time }
    // - moves with moveCircle, slides on obstacles
    // - fires while `firing` on cooldown: for bulletCount bullets with spread,
    //   spawns new Entities.Bullet via env.spawnBullet (fromPlayer:true)
    // - handles ability activation when env.useAbility is true and cooldown ok
    // - ticks invuln / shield / ghost / slowmo timers
  hit(dmg /*always called with 50*/) -> { blocked: bool, health: number }
    // blocked (invulnerable: invuln>0, shield active, or ghost active) or not;
    // on a real hit: health -= 50, invuln = 1.2
  draw(ctx)           // flat layered ship (ART.md §4): rolled body shape with
                      // dark outline + light crescent, aim visor, barrel
                      // capsule, thruster flame while moving; shield ring,
                      // ghost outline, i-frame blink

class Entities.Gunk:
  constructor(type, x, y, statMult /*wave multiplier*/, rng /*run Rng for
              fire-phase, orbit drift, aim inaccuracy*/)
  pos {x,y}; radius // 12–20 by shape size
  update(dt, env)
    // env = { player:{x,y}, obstacles:[rect], spawnBullet(b), time }
    // - orbits the player trying to stay near `keepDist`, gentle tangential drift
    // - separates from other gunks via env.others? NO: Game handles separation
    // - fires per `pattern` aimed at player (±4° inaccuracy):
    //     aimed: 1 bullet; spread3: 3 at -8/0/+8°; burst3: 3 over 0.18 s;
    //     ring8: 8 bullets all directions (slow bullets, 0.6× speed)
    //   enemy bullets are Entities.Bullet(fromPlayer:false, dmg 50)
  hit(dmg) -> bool  // true if died
  draw(ctx)         // gooey specimen (ART.md §4): wobbling two-harmonic blob,
                    // dark outline, light crescent + glint, hanging drips,
                    // player-tracking pupils, periodic blink, spawn pop, hit flash

class Entities.Bullet:
  constructor({x,y,vx,vy,r,dmg,color,fromPlayer,life=2.2})
  update(dt) -> bool // false when life expired or outside world bounds
  draw(ctx)          // flat pellet with a motion tail and a light core dot
```

### 6.4 `Effects` (js/effects.js)

```
Effects.init()                  // safe to call before audio unlock; subscribes to
                                // Engine 'first-interaction' to create AudioContext
Effects.update(dt); Effects.draw(ctx)   // called by Game AFTER world drawing
Effects.drawFloor(ctx)           // floor layer, called BEFORE entities:
                                 // fading splat decals (ART.md §5)
Effects.splat(x, y, color)       // spawn one pooled floor splat
Effects.burst(x, y, color, n)   // particle explosion
Effects.ring(x, y, color)       // expanding ring
Effects.floatText(x, y, text, color)
Effects.shake(mag)              // skipped when Engine.reducedMotion
Effects.applyShake(ctx) / Effects.endShake(ctx)  // ctx.save + translate /
                                                 // ctx.restore; Game wraps world drawing
Effects.hitFlash()              // triggers the #vignette DOM flash (adds/removes class)
Effects.setMuted(m)             // persists 'randomly-gunk-muted'; updates #btn-mute
Effects.muted
Effects.sfx = { shoot(), hit(), enemyDie(), playerHurt(), ability(), gameover(), uiClick() }
  // tiny WebAudio synth blips; every call is a no-op while muted or before
  // the AudioContext exists (unlocked by first interaction)
```

### 6.5 `Controls` (js/controls.js)

```
Controls.bind(canvas)                    // attach pointer/touch listeners once
Controls.readMove(out)                   // fill {x,y} with -1..1 move intent
Controls.readAim(out, playerPos, gunks)  // fill {x,y} player-relative aim
Controls.readFiring() -> bool            // fire intent (auto in touch mode)
Controls.resetTouch()                    // drop stale joystick state
Controls.drawJoystick(ctx)               // on-touch joystick indicator
```

### 6.6 `World` (js/world.js)

```
World.build(map)     // render a run's map ONCE into an offscreen 960x600
                    // canvas: bg fill, floor pattern, extruded walls,
                    // containment frame, edge vignette (ART.md §4)
World.draw(ctx)     // blit the cached map; cheap no-op before the first build
World.drawMenu(ctx, t) // blit the cached map dimmed behind the menu + slow
                    // drifting ambience blobs; t = seconds in the menu
```

### 6.7 `Game` (js/game.js — written by the lead, not by coder agents)

`Game.init()`, `Game.frame(dt, ctx)`. Owns: run lifecycle, waves, enemy
separation, collisions, score/HUD wiring, overlays, touch joystick + auto-aim,
ability button, pause/mute buttons, game-over summary.

## 7. DOM contract (index.html must contain exactly these ids)

Labels live in the markup (small-caps `.stat-label` spans); JS writes ONLY
values into the value spans (ART.md §1). The ability button carries a
`--cd` custom property (0..1 cooldown fraction) and a `ready` class set by
game.js.

```
<canvas id="game-canvas">
<div id="hud"> …
  <span id="score">, <span id="best"> (chip #best-chip, hidden while 0),
  <span id="wave">,
  <div id="health-wrap"><div id="health-fill"></div><span id="health-label"></span></div>,
  <button id="ability-btn" aria-label="Use ability (E)"><span id="ability-cd"></span></button>,
  <button id="btn-pause" aria-label="Pause (P)">, <button id="btn-mute"
  aria-label="Toggle sound">Sound <span id="mute-state"></span></button>
<div id="vignette">            // full-screen red flash element, hidden by default
<div id="announce">            // centered wave announcement, hidden by default
<section id="ov-menu" class="overlay">   // stacked h1 brand (RANDOMLY / GUNK),
  // run preview specimen tags: #slot-char/#slot-gun/#slot-ability containers
  // (--swatch custom property) holding #run-char + #run-char-desc, #run-gun +
  // #run-gun-desc, #run-ability + #run-ability-desc; seed chip #run-seed;
  // #btn-start, #btn-reroll, controls help
<section id="ov-pause" class="overlay hidden">  // #btn-resume, #btn-restart-p, #btn-menu-p
<section id="ov-over"  class="overlay hidden">  // #final-score, #final-best, #final-waves,
                                                 // #over-summary, #btn-restart
```
`index.html` loads scripts with `defer` in the order of §2 and includes
`<meta name="viewport" content="width=device-width, initial-scale=1">`.

## 8. Tuning constants (single source of truth)

| constant | value |
|---|---|
| World | 960 × 600 |
| Player radius / speed | 14 (11 small perk) / 215 px/s |
| Player HP / hit damage / i-frames | 100 / 50 / 1.2 s |
| Bullet life | 2.2 s |
| Gunk radius | 12–20 |
| Wave size | min(1 + wave, 9) |
| Wave stat multiplier | min(1 + (wave−1) × 0.06, 1.5) |
| Enemy contact damage | 50 (same as a bullet) |
| Intermission | 2.5 s |
| localStorage keys | `randomly-gunk-best`, `randomly-gunk-muted` |

## 9. Definition of done (per module)

1. `node --check <file>` passes.
2. Zero console errors on load, during play, and on the full cycle
   menu → play → pause → game over → restart.
3. Module uses only the APIs listed in this spec from other modules.
4. Follows `docs/STANDARD.md` (engineering standard) and `docs/ART.md`
   (art direction) for anything visual.
