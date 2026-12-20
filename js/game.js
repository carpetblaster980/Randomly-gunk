'use strict';

/*
 * Randomly Gunk — orchestrator: run lifecycle, waves, collisions, HUD wiring,
 * overlays and touch controls. Owns the game flow described in docs/SPEC.md
 * §4–§6.5; every module is used only through its public API.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */

const Game = (() => {
  /* ---- Tuning constants (SPEC §4, §8) ---- */
  const WAVE_BASE_COUNT = 2;        // gunks in wave 1 = 2 + wave
  const WAVE_MAX_COUNT = 9;         // per-wave spawn cap
  const WAVE_STAT_STEP = 0.06;      // enemy speed/fire rate growth per wave
  const WAVE_STAT_CAP = 1.5;        // ...capped at +50%
  const WAVE_INTERMISSION = 2.5;    // s between waves
  const WAVE_ENTRY_DELAY = 0.5;     // s between staggered spawns
  const WAVE_START_DELAY = 0.8;     // s before wave 1
  const SPAWN_MIN_DIST = 260;       // px: gunks never spawn near the player
  const SPAWN_EDGE_INSET = 30;      // px: spawn band just inside the world edge
  const SPAWN_TRIES = 12;           // spawn sampling attempts
  const PLAYER_HIT_DAMAGE = 50;     // Design.md: every player hit is exactly 50
  const REPEL_RADIUS = 180;         // px: Stink Burst clear radius
  const REPEL_KNOCKBACK = 240;      // px: Stink Burst gunk knockback
  const CONTACT_KNOCKBACK = 60;     // px: gunk shoved away after touching you
  const JOYSTICK_RADIUS = 60;       // px of drag for full speed (touch)
  const JOYSTICK_DEADZONE = 8;      // px of touch deadzone
  const SLOWMO_SCALE = 0.45;        // Engine.timeScale during Gunk Time
  const FLOOR_CELL = 48;            // px between floor pattern cells
  const MENU_BG_ALPHA = 0.35;       // dimmed preview map in the menu
  const TAU = Math.PI * 2;
  const BEST_KEY = 'randomly-gunk-best';
  const ABILITY_SHORT = {
    dash: 'DASH', shield: 'SHIELD', slowmo: 'SLOW', ghost: 'GHOST', repel: 'REPEL',
  };
  const DOM_IDS = [
    'score', 'best', 'wave', 'health-wrap', 'health-fill', 'health-label',
    'ability-btn', 'ability-cd', 'btn-pause', 'btn-mute', 'announce',
    'ov-menu', 'ov-pause', 'ov-over', 'run-char', 'run-gun', 'run-ability',
    'btn-start', 'btn-reroll', 'btn-resume', 'btn-restart-p', 'btn-restart',
    'final-score', 'final-best', 'final-waves', 'over-summary',
  ];
  const OVERLAYS = ['ov-menu', 'ov-pause', 'ov-over'];

  /* ---- Run state ---- */
  let previewRun = null;   // rolled loadout shown in the menu
  let run = null;          // active run {seed, rng, character, gun, ability, map}
  let player = null;       // Entities.Player of the active run
  const gunks = [];        // Entities.Gunk, alive this frame
  const playerBullets = [];  // Entities.Bullet fromPlayer
  const enemyBullets = [];   // Entities.Bullet !fromPlayer
  const spawnQueue = [];   // pending { delay, type, statMult }
  let wave = 0;
  let waveActive = false;  // current wave still spawning/alive
  let intermission = 0;    // s until the next wave starts
  let score = 0;
  let best = 0;
  let time = 0;            // world clock, s
  let useAbility = false;  // one-frame ability request (E key / HUD button)
  let touchActive = false; // virtual joystick engaged
  const touchOrigin = { x: 0, y: 0 };
  const dom = {};          // cached elements, keyed by DOM id
  const hud = {};          // last written HUD values (DOM writes only on change)

  // Reusable per-frame env objects (STANDARD §6: no hot-loop allocation).
  const playerEnv = {
    move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, firing: false, useAbility: false,
    enemies: gunks, obstacles: null, spawnBullet: pushPlayerBullet, time: 0,
  };
  const gunkEnv = {
    player: { x: 0, y: 0 }, obstacles: null, spawnBullet: pushEnemyBullet, time: 0,
  };
  const knockScratch = { x: 0, y: 0, radius: 0 };  // moveCircle input for knockback

  /** Route a player bullet into the active list. @param {object} b bullet */
  function pushPlayerBullet(b) {
    playerBullets.push(b);
  }

  /** Route an enemy bullet into the active list. @param {object} b bullet */
  function pushEnemyBullet(b) {
    enemyBullets.push(b);
  }

  /* ---- Small helpers ---- */
  /** Best score, private-mode safe. @return {number} */
  function loadBest() {
    try {
      const v = parseInt(window.localStorage.getItem(BEST_KEY), 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (e) {
      return 0;
    }
  }

  /** Persist the best score, private-mode safe. @param {number} v */
  function saveBest(v) {
    try {
      window.localStorage.setItem(BEST_KEY, String(v));
    } catch (e) { /* keep the runtime value only */ }
  }

  /** True when a bullet overlaps any map obstacle. @param {object} b bullet */
  function bulletHitsObstacle(b) {
    for (const o of run.map.obstacles) {
      if (Engine.utils.circleRect(b.x, b.y, b.r, o)) return true;
    }
    return false;
  }

  /** Show the centered wave announcement (re-triggering its CSS animation). */
  function announce(text) {
    dom.announce.textContent = text;
    dom.announce.classList.remove('show');
    void dom.announce.offsetWidth;  // restart the keyframe animation
    dom.announce.classList.add('show');
  }

  /** Hide every overlay. */
  function hideOverlays() {
    for (const id of OVERLAYS) dom[id].classList.add('hidden');
  }

  /** Hide every overlay except `id`. @param {string} id overlay to show */
  function showOverlay(id) {
    hideOverlays();
    dom[id].classList.remove('hidden');
  }

  /** Wire one HUD/menu button: play the UI click, then run `fn`. */
  function bindClick(id, fn) {
    dom[id].addEventListener('click', () => {
      Effects.sfx.uiClick();
      fn();
    });
  }

  /* ---- HUD (every value written only when it changes) ---- */
  /** Cache and write one text node if it changed. */
  function setHud(key, text) {
    if (hud[key] === text) return;
    hud[key] = text;
    dom[key].textContent = text;
  }

  /** Refresh score/best/wave/health/ability HUD from live state. */
  function updateHud() {
    setHud('score', 'Score ' + score);
    setHud('best', best > 0 ? 'Best ' + best : '');
    setHud('wave', wave > 0 ? 'Wave ' + wave : '');
    if (player) {
      const h = Math.max(0, player.health);
      const m = player.maxHealth;
      const hText = 'HP ' + h + '/' + m;
      if (hud.health !== hText) {
        hud.health = hText;
        dom['health-label'].textContent = hText;
        dom['health-fill'].style.width = Math.round((100 * h) / m) + '%';
      }
      const low = h <= m / 2;  // number + color, never color alone (STANDARD §7)
      if (hud.low !== low) {
        hud.low = low;
        dom['health-wrap'].classList.toggle('low', low);
      }
    }
    const ability = run ? run.ability : previewRun ? previewRun.ability : null;
    let label = '';
    if (ability) {
      label = player && !player.abilityReady
        ? player.abilityCdRemaining.toFixed(1) + 's'
        : (ABILITY_SHORT[ability.id] || 'READY');
    }
    if (hud.ability !== label) {
      hud.ability = label;
      dom['ability-cd'].textContent = label;
    }
  }

  /* ---- Input interpretation ---- */
  /** -1..1 move intent: touch joystick first, then WASD/arrows. */
  function readMove() {
    const move = playerEnv.move;
    if (touchActive) {
      const px = Engine.input.pointer.x - touchOrigin.x;
      const py = Engine.input.pointer.y - touchOrigin.y;
      const len = Math.hypot(px, py);
      if (len < JOYSTICK_DEADZONE) {
        move.x = 0; move.y = 0;
        return;
      }
      const k = Math.min(1, len / JOYSTICK_RADIUS) / len;  // analog, capped at 1
      move.x = px * k;
      move.y = py * k;
      return;
    }
    const keys = Engine.input.keys;
    const left = keys.has('KeyA') || keys.has('ArrowLeft');
    const right = keys.has('KeyD') || keys.has('ArrowRight');
    const up = keys.has('KeyW') || keys.has('ArrowUp');
    const down = keys.has('KeyS') || keys.has('ArrowDown');
    move.x = (right ? 1 : 0) - (left ? 1 : 0);
    move.y = (down ? 1 : 0) - (up ? 1 : 0);
  }

  /** Aim vector: mouse position on desktop, nearest gunk on touch. */
  function readAim() {
    const aim = playerEnv.aim;
    if (!Engine.input.hasTouch) {
      aim.x = Engine.input.pointer.x;
      aim.y = Engine.input.pointer.y;
      return;
    }
    let nearest = null;
    let bestD2 = Infinity;
    for (const g of gunks) {
      const d2 = Engine.utils.dist2(player.pos.x, player.pos.y, g.pos.x, g.pos.y);
      if (d2 < bestD2) { bestD2 = d2; nearest = g; }
    }
    if (nearest) {
      aim.x = nearest.pos.x - player.pos.x;
      aim.y = nearest.pos.y - player.pos.y;
    } else {
      aim.x = 0; aim.y = 0;  // keeps the player's previous aim
    }
  }

  /** True while the player should be firing (auto-fire on touch). */
  function readFiring() {
    if (Engine.input.hasTouch) return true;
    return Engine.input.pointer.down || Engine.input.keys.has('Space');
  }

  /* ---- Waves & spawning ---- */
  /** Queue the next wave's gunk types and announce it. */
  function startWave() {
    wave++;
    const count = Math.min(WAVE_BASE_COUNT + wave, WAVE_MAX_COUNT);
    const statMult = Math.min(1 + (wave - 1) * WAVE_STAT_STEP, WAVE_STAT_CAP);
    for (let i = 0; i < count; i++) {
      spawnQueue.push({
        delay: i * WAVE_ENTRY_DELAY,
        type: Randomizer.enemyType(run.rng),
        statMult,
      });
    }
    waveActive = true;
    announce('WAVE ' + wave);
    updateHud();
  }

  /** A point on a random edge, far from the player and clear of obstacles. */
  function spawnPos(radius) {
    const w = Engine.W, h = Engine.H;
    for (let t = 0; t < SPAWN_TRIES; t++) {
      const side = run.rng.int(0, 3);
      let x, y;
      if (side === 0) { x = run.rng.range(SPAWN_EDGE_INSET, w - SPAWN_EDGE_INSET); y = SPAWN_EDGE_INSET + radius; }
      else if (side === 1) { x = run.rng.range(SPAWN_EDGE_INSET, w - SPAWN_EDGE_INSET); y = h - SPAWN_EDGE_INSET - radius; }
      else if (side === 2) { x = SPAWN_EDGE_INSET + radius; y = run.rng.range(SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET); }
      else { x = w - SPAWN_EDGE_INSET - radius; y = run.rng.range(SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET); }
      if (Engine.utils.dist(x, y, player.pos.x, player.pos.y) < SPAWN_MIN_DIST) continue;
      let blocked = false;
      for (const o of run.map.obstacles) {
        if (Engine.utils.circleRect(x, y, radius, o)) { blocked = true; break; }
      }
      if (!blocked) return { x, y };
    }
    // Fallback: the corner farthest from the player.
    let bx = SPAWN_EDGE_INSET, by = SPAWN_EDGE_INSET, bd = -1;
    const corners = [
      [SPAWN_EDGE_INSET, SPAWN_EDGE_INSET], [w - SPAWN_EDGE_INSET, SPAWN_EDGE_INSET],
      [SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET], [w - SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET],
    ];
    for (const c of corners) {
      const d2 = Engine.utils.dist2(c[0], c[1], player.pos.x, player.pos.y);
      if (d2 > bd) { bd = d2; bx = c[0]; by = c[1]; }
    }
    return { x: bx, y: by };
  }

  /** Drain the spawn queue, then progress intermission/wave states. */
  function updateSpawning(dt) {
    for (const s of spawnQueue) s.delay -= dt;
    while (spawnQueue.length > 0 && spawnQueue[0].delay <= 0) {
      const s = spawnQueue.shift();
      const pos = spawnPos(s.type.radius);
      gunks.push(new Entities.Gunk(s.type, pos.x, pos.y, s.statMult, run.rng));
    }
    if (waveActive && spawnQueue.length === 0 && gunks.length === 0) {
      waveActive = false;
      intermission = WAVE_INTERMISSION;
    } else if (!waveActive && intermission > 0) {
      intermission -= dt;
      if (intermission <= 0) startWave();
    }
  }

  /* ---- Effects on being hit / abilities ---- */
  /** The shared "you took 50" feedback: flash, shake, sound. */
  function onPlayerHit() {
    Effects.hitFlash();
    Effects.shake(8);
    Effects.sfx.playerHurt();
  }

  /** Shove a gunk by (dx, dy), sliding on obstacles and clamped to the world. */
  function knockGunk(g, dx, dy) {
    knockScratch.x = g.pos.x;
    knockScratch.y = g.pos.y;
    knockScratch.radius = g.radius;
    Entities.moveCircle(knockScratch, dx, dy, run.map.obstacles);
    g.pos.x = knockScratch.x;
    g.pos.y = knockScratch.y;
  }

  /** Stink Burst: clear enemy bullets and knock gunks away (SPEC §5). */
  function doRepel() {
    Effects.ring(player.pos.x, player.pos.y, '#ffffff');
    Effects.shake(6);
    const r2 = REPEL_RADIUS * REPEL_RADIUS;
    for (let i = enemyBullets.length - 1; i >= 0; i--) {
      const b = enemyBullets[i];
      if (Engine.utils.dist2(b.x, b.y, player.pos.x, player.pos.y) <= r2) {
        Effects.burst(b.x, b.y, b.color, 4);
        enemyBullets.splice(i, 1);
      }
    }
    for (const g of gunks) {
      const dx = g.pos.x - player.pos.x, dy = g.pos.y - player.pos.y;
      const d2 = dx * dx + dy * dy;
      if (d2 <= r2) {
        const d = Math.sqrt(d2) || 1;
        knockGunk(g, (dx / d) * REPEL_KNOCKBACK, (dy / d) * REPEL_KNOCKBACK);
      }
    }
  }

  /* ---- Simulation ---- */
  /** Push overlapping gunks apart (pairwise, no allocation). */
  function separateGunks() {
    for (let i = 0; i < gunks.length; i++) {
      const a = gunks[i];
      for (let j = i + 1; j < gunks.length; j++) {
        const b = gunks[j];
        const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y;
        const min = a.radius + b.radius;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) / 2;
        const nx = (dx / d) * push, ny = (dy / d) * push;
        a.pos.x -= nx; a.pos.y -= ny;
        b.pos.x += nx; b.pos.y += ny;
      }
    }
  }

  /** Age both bullet lists, dropping dead ones. */
  function updateBullets(dt) {
    for (let i = playerBullets.length - 1; i >= 0; i--) {
      if (!playerBullets[i].update(dt)) playerBullets.splice(i, 1);
    }
    for (let i = enemyBullets.length - 1; i >= 0; i--) {
      if (!enemyBullets[i].update(dt)) enemyBullets.splice(i, 1);
    }
  }

  /** Player bullets vs obstacles and gunks: score, effects, kills. */
  function collidePlayerBullets() {
    for (let i = playerBullets.length - 1; i >= 0; i--) {
      const b = playerBullets[i];
      let dead = bulletHitsObstacle(b);
      if (dead) Effects.burst(b.x, b.y, b.color, 4);
      if (!dead) {
        for (let j = gunks.length - 1; j >= 0; j--) {
          const g = gunks[j];
          if (!Engine.utils.circleCircle(b.x, b.y, b.r, g.pos.x, g.pos.y, g.radius)) continue;
          dead = true;
          if (g.hit(b.dmg)) {
            const pts = g.type.points * wave;
            score += pts;
            Effects.burst(g.pos.x, g.pos.y, g.type.color, 14);
            Effects.ring(g.pos.x, g.pos.y, g.type.color);
            Effects.floatText(g.pos.x, g.pos.y, '+' + pts, g.type.color);
            Effects.sfx.enemyDie();
            gunks.splice(j, 1);
          } else {
            Effects.burst(b.x, b.y, g.type.color, 5);
            Effects.sfx.hit();
          }
          break;
        }
      }
      if (dead) playerBullets.splice(i, 1);
    }
  }

  /** Enemy bullets & gunk contact vs the player: exactly 50 per hit. */
  function collideEnemyAttacks() {
    for (let i = enemyBullets.length - 1; i >= 0; i--) {
      const b = enemyBullets[i];
      let dead = bulletHitsObstacle(b);
      if (dead) Effects.burst(b.x, b.y, b.color, 4);
      if (!dead && Engine.utils.circleCircle(b.x, b.y, b.r,
          player.pos.x, player.pos.y, player.radius)) {
        dead = true;
        if (!player.hit(PLAYER_HIT_DAMAGE).blocked) onPlayerHit();
      }
      if (dead) enemyBullets.splice(i, 1);
    }
    for (const g of gunks) {
      if (!Engine.utils.circleCircle(g.pos.x, g.pos.y, g.radius,
          player.pos.x, player.pos.y, player.radius)) continue;
      if (player.hit(PLAYER_HIT_DAMAGE).blocked) continue;
      onPlayerHit();
      const dx = g.pos.x - player.pos.x, dy = g.pos.y - player.pos.y;
      const d = Math.hypot(dx, dy) || 1;
      knockGunk(g, (dx / d) * CONTACT_KNOCKBACK, (dy / d) * CONTACT_KNOCKBACK);
    }
  }

  /** One playing tick: player, waves, gunks, bullets, collisions, HUD. */
  function updatePlaying(dt) {
    time += dt;
    readMove();
    readAim();
    playerEnv.firing = readFiring();
    playerEnv.useAbility = useAbility;
    playerEnv.obstacles = run.map.obstacles;
    playerEnv.time = time;
    const wasReady = player.abilityReady;
    player.update(dt, playerEnv);
    useAbility = false;  // one-frame request consumed
    if (wasReady && !player.abilityReady) {
      Effects.sfx.ability();
      Effects.ring(player.pos.x, player.pos.y, run.character.color);
    }
    Engine.timeScale = player.slowmoActive ? SLOWMO_SCALE : 1;
    if (player.repulsePulse) {
      player.repulsePulse = false;
      doRepel();
    }

    updateSpawning(dt);

    gunkEnv.player.x = player.pos.x;
    gunkEnv.player.y = player.pos.y;
    gunkEnv.obstacles = run.map.obstacles;
    gunkEnv.time = time;
    for (const g of gunks) g.update(dt, gunkEnv);
    separateGunks();

    updateBullets(dt);
    collidePlayerBullets();
    if (player.died) { gameOver(); return; }
    collideEnemyAttacks();
    if (player.died) { gameOver(); return; }

    Effects.update(dt);
    updateHud();
  }

  /* ---- Rendering ---- */
  /** The map background: base fill, floor pattern, obstacle rects. */
  function drawMap(ctx, map) {
    const pal = map.palette;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, Engine.W, Engine.H);
    drawFloor(ctx, pal, map.pattern);
    ctx.lineWidth = 2;
    for (const o of map.obstacles) {
      ctx.fillStyle = pal.wall;
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.strokeStyle = pal.wallEdge;
      ctx.strokeRect(o.x + 1, o.y + 1, o.w - 2, o.h - 2);
    }
  }

  /** One of three floor patterns in low-contrast palette tones. */
  function drawFloor(ctx, pal, pattern) {
    if (pattern === 'dots') {
      let row = 0;
      for (let y = FLOOR_CELL; y < Engine.H; y += FLOOR_CELL, row++) {
        const shift = (row % 2) * FLOOR_CELL / 2;
        ctx.fillStyle = row % 2 === 0 ? pal.floorA : pal.floorB;
        for (let x = FLOOR_CELL / 2 + shift; x < Engine.W; x += FLOOR_CELL) {
          ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
        }
      }
    } else if (pattern === 'checkers') {
      ctx.fillStyle = pal.floorA;
      let row = 0;
      for (let y = 0; y < Engine.H; y += FLOOR_CELL, row++) {
        let col = 0;
        for (let x = 0; x < Engine.W; x += FLOOR_CELL, col++) {
          if ((row + col) % 2 === 0) ctx.fillRect(x, y, FLOOR_CELL, FLOOR_CELL);
        }
      }
    } else {  // 'grid'
      ctx.strokeStyle = pal.floorA;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = FLOOR_CELL; x < Engine.W; x += FLOOR_CELL) {
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, Engine.H);
      }
      for (let y = FLOOR_CELL; y < Engine.H; y += FLOOR_CELL) {
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(Engine.W, y + 0.5);
      }
      ctx.stroke();
    }
  }

  /** The live world: map, gunks, bullets, player, then effects on top. */
  function drawScene(ctx) {
    if (!run) return;
    Effects.applyShake(ctx);
    drawMap(ctx, run.map);
    for (const g of gunks) g.draw(ctx);
    for (const b of enemyBullets) b.draw(ctx);
    for (const b of playerBullets) b.draw(ctx);
    if (player) player.draw(ctx);
    Effects.endShake(ctx);
    Effects.draw(ctx);
  }

  /** Menu backdrop: the upcoming run's map, dimmed. */
  function drawMenuBackground(ctx) {
    if (!previewRun) return;
    ctx.save();
    ctx.globalAlpha = MENU_BG_ALPHA;
    drawMap(ctx, previewRun.map);
    ctx.restore();
  }

  /* ---- Run lifecycle ---- */
  /** Roll the menu preview loadout and fill the preview card + seed. */
  function makePreview() {
    previewRun = Randomizer.run();
    dom['run-char'].textContent = previewRun.character.name + ' — '
      + previewRun.character.perk.label + ': ' + previewRun.character.perk.desc;
    dom['run-gun'].textContent = previewRun.gun.name + ' — ' + previewRun.gun.desc;
    dom['run-ability'].textContent = previewRun.ability.name + ' — '
      + previewRun.ability.desc + ' · seed ' + previewRun.seed;
    dom['ability-btn'].setAttribute('aria-label',
      'Use ability: ' + previewRun.ability.name + ' (E)');
    updateHud();
  }

  /** Begin a run from the preview (full re-roll by SPEC §4). */
  function startRun() {
    run = previewRun || Randomizer.run();
    previewRun = null;
    player = new Entities.Player(run);
    gunks.length = 0;
    playerBullets.length = 0;
    enemyBullets.length = 0;
    spawnQueue.length = 0;
    wave = 0;
    waveActive = false;
    intermission = WAVE_START_DELAY;
    score = 0;
    time = 0;
    useAbility = false;
    touchActive = false;
    Engine.timeScale = 1;
    updateHud();
    Engine.setState('playing');
  }

  /** End the run: save best, fill the summary card, play the sting. */
  function gameOver() {
    if (score > best) {
      best = score;
      saveBest(best);
    }
    Engine.timeScale = 1;
    dom['final-score'].textContent = 'Score ' + score;
    dom['final-best'].textContent = 'Best ' + best;
    dom['final-waves'].textContent = 'Wave reached ' + wave;
    dom['over-summary'].textContent = 'Seed ' + run.seed + ' · '
      + run.character.name + ' with the ' + run.gun.name + ' · ' + run.ability.name;
    Effects.sfx.gameover();
    Effects.shake(10);
    updateHud();
    Engine.setState('gameover');
  }

  /* ---- Events & wiring ---- */
  /** Key handling: pause keys, ability key. */
  function onKey(data) {
    if (data.code === 'KeyP' || data.code === 'Escape') {
      Engine.togglePause();  // no-op outside playing/paused
      return;
    }
    if (data.code === 'KeyE') useAbility = true;
  }

  /** Engine state events, HUD/menu buttons, touch joystick tracking. */
  function bindEvents() {
    Engine.on('state:playing', () => {
      touchActive = false;  // stale joystick state from before the pause
      hideOverlays();
    });
    Engine.on('state:paused', () => showOverlay('ov-pause'));
    Engine.on('state:menu', () => showOverlay('ov-menu'));
    Engine.on('state:gameover', () => showOverlay('ov-over'));
    Engine.on('key:down', onKey);

    bindClick('btn-start', startRun);
    bindClick('btn-reroll', makePreview);
    bindClick('btn-restart', () => { makePreview(); startRun(); });
    bindClick('btn-restart-p', () => { makePreview(); startRun(); });
    bindClick('btn-resume', () => Engine.togglePause());
    bindClick('btn-pause', () => Engine.togglePause());
    bindClick('btn-mute', () => {
      Effects.setMuted(!Effects.muted);
      if (!Effects.muted) Effects.sfx.uiClick();
    });
    dom['ability-btn'].addEventListener('click', () => { useAbility = true; });

    // Virtual joystick: only touch pointers; positions come from Engine.input.
    const canvas = document.getElementById('game-canvas');
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      touchActive = true;
      touchOrigin.x = Engine.input.pointer.x;
      touchOrigin.y = Engine.input.pointer.y;
    });
    const endTouch = (e) => {
      if (e.pointerType !== 'touch') return;
      touchActive = false;
    };
    canvas.addEventListener('pointerup', endTouch);
    canvas.addEventListener('pointercancel', endTouch);
  }

  /* ---- Public API (SPEC §6.5) ---- */
  return {
    /** Cache the DOM, load the best score, roll the first preview, start. */
    init() {
      for (const id of DOM_IDS) dom[id] = document.getElementById(id);
      best = loadBest();
      Engine.init();
      Effects.init();
      bindEvents();
      makePreview();
      updateHud();
      Engine.start();
    },

    /** Engine calls this every frame with (dt, ctx); dispatch on state. */
    frame(dt, ctx) {
      switch (Engine.state) {
        case 'playing':
          updatePlaying(dt);
          drawScene(ctx);
          break;
        case 'paused':
          drawScene(ctx);  // frozen world under the pause overlay
          break;
        case 'gameover':
          Effects.update(dt);  // let the death particles settle
          drawScene(ctx);
          break;
        default:  // 'menu'
          drawMenuBackground(ctx);
          Effects.update(dt);
          Effects.draw(ctx);
          break;
      }
    },
  };
})();

window.addEventListener('DOMContentLoaded', () => { Game.init(); });
