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
  const WAVE_BASE_COUNT = 1;        // gunks in wave 1 = 1 + wave (gentle start)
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
  const SLOWMO_SCALE = 0.45;        // Engine.timeScale during Gunk Time
  const SHAKE_PLAYER_HIT = 8;       // screen shake magnitudes, px
  const SHAKE_REPEL = 6;
  const SHAKE_GAMEOVER = 10;
  const UI_ACCENT = '#c8f542';      // ART.md chrome accent (ability swatch)
  const KNOCK_STEP = 20;            // px: knockback sub-steps can't tunnel walls
  const BEST_KEY = 'randomly-gunk-best';
  const ABILITY_SHORT = {
    dash: 'DASH', shield: 'SHIELD', slowmo: 'SLOW', ghost: 'GHOST', repel: 'REPEL',
  };
  const DOM_IDS = [
    'score', 'best', 'best-chip', 'wave', 'health-wrap', 'health-fill',
    'health-label', 'ability-btn', 'ability-cd', 'btn-pause', 'btn-mute',
    'announce', 'ov-menu', 'ov-pause', 'ov-over', 'run-char', 'run-char-desc',
    'run-gun', 'run-gun-desc', 'run-ability', 'run-ability-desc', 'run-seed',
    'slot-char', 'slot-gun', 'slot-ability', 'btn-start', 'btn-reroll',
    'btn-resume', 'btn-restart-p', 'btn-menu-p', 'btn-restart',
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
  let menuClock = 0;       // seconds in the menu, drives the ambience drift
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

  /** Route a player bullet into the active list (with the firing blip). */
  function pushPlayerBullet(b) {
    playerBullets.push(b);
    Effects.sfx.shoot();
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

  /** Refresh score/best/wave/health/ability HUD from live state. Values are
   *  numbers only — labels live in the markup (SPEC §7, ART.md §1). */
  function updateHud() {
    setHud('score', String(score));
    setHud('best', best > 0 ? String(best) : '');
    const bestVisible = best > 0;
    if (hud.bestVisible !== bestVisible) {
      hud.bestVisible = bestVisible;
      dom['best-chip'].classList.toggle('hidden', !bestVisible);
    }
    setHud('wave', wave > 0 ? String(wave) : '–');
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
    let cdFrac = 0;
    let ready = true;
    if (ability) {
      if (player && !player.abilityReady) {
        ready = false;
        label = player.abilityCdRemaining.toFixed(1) + 's';
        cdFrac = Math.min(1, player.abilityCdRemaining / player.abilityCdTotal);
      } else {
        label = ABILITY_SHORT[ability.id] || 'READY';
      }
    }
    if (hud.ability !== label) {
      hud.ability = label;
      dom['ability-cd'].textContent = label;
    }
    if (hud.abilityReady !== ready) {
      hud.abilityReady = ready;
      dom['ability-btn'].classList.toggle('ready', ready);
    }
    if (hud.cdPct !== cdFrac) {
      hud.cdPct = cdFrac;
      dom['ability-btn'].style.setProperty('--cd', String(cdFrac));
    }
  }

  /* ---- Input interpretation (delegated to Controls, js/controls.js) ---- */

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
    // Fallback: the farthest corner that is clear of obstacles (last resort:
    // the farthest corner of all, so a wave can never stall on a spawn).
    const corners = [
      [SPAWN_EDGE_INSET, SPAWN_EDGE_INSET], [w - SPAWN_EDGE_INSET, SPAWN_EDGE_INSET],
      [SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET], [w - SPAWN_EDGE_INSET, h - SPAWN_EDGE_INSET],
    ];
    let best = null, bestClear = null, bd = -1, bdc = -1;
    for (const c of corners) {
      const d2 = Engine.utils.dist2(c[0], c[1], player.pos.x, player.pos.y);
      let blocked = false;
      for (const o of run.map.obstacles) {
        if (Engine.utils.circleRect(c[0], c[1], radius, o)) { blocked = true; break; }
      }
      if (!blocked && d2 > bdc) { bdc = d2; bestClear = c; }
      if (d2 > bd) { bd = d2; best = c; }
    }
    const pick = bestClear || best;
    return { x: pick[0], y: pick[1] };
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
    Effects.shake(SHAKE_PLAYER_HIT);
    Effects.sfx.playerHurt();
  }

  /** Shove a gunk by (dx, dy) in wall-safe sub-steps: moveCircle only checks
   *  the endpoint, so one big step could tunnel a thin wall (240 > 60 + 2r). */
  function knockGunk(g, dx, dy) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / KNOCK_STEP));
    knockScratch.x = g.pos.x;
    knockScratch.y = g.pos.y;
    knockScratch.radius = g.radius;
    for (let i = 0; i < steps; i++) {
      Entities.moveCircle(knockScratch, dx / steps, dy / steps, run.map.obstacles);
    }
    g.pos.x = knockScratch.x;
    g.pos.y = knockScratch.y;
  }

  /** Stink Burst: clear enemy bullets and knock gunks away (SPEC §5). */
  function doRepel() {
    Effects.ring(player.pos.x, player.pos.y, '#ffffff');
    Effects.shake(SHAKE_REPEL);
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
  /** Push overlapping gunks apart, sliding on obstacles (no wall clipping). */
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
        knockGunk(a, -nx, -ny);
        knockGunk(b, nx, ny);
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
            Effects.splat(g.pos.x, g.pos.y, g.type.color);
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
        const res = player.hit(PLAYER_HIT_DAMAGE);
        if (res.blocked) {
          // Ghost lets bullets pass through untouched; shield/i-frames absorb.
          dead = !player.ghostActive;
        } else {
          dead = true;
          onPlayerHit();
        }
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
    Controls.readMove(playerEnv.move);
    Controls.readAim(playerEnv.aim, player.pos, gunks);
    playerEnv.firing = Controls.readFiring();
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
  /** The live world: cached map, gunks, bullets, player, then effects. */
  function drawScene(ctx) {
    if (!run) return;
    Effects.applyShake(ctx);
    World.draw(ctx);
    Effects.drawFloor(ctx);  // splat decals sit on the floor, under entities
    Controls.drawJoystick(ctx);
    for (const g of gunks) g.draw(ctx);
    for (const b of enemyBullets) b.draw(ctx);
    for (const b of playerBullets) b.draw(ctx);
    if (player) player.draw(ctx);
    Effects.endShake(ctx);
    Effects.draw(ctx);
  }

  /** Menu backdrop: the upcoming run's map, dimmed, with drifting ambience. */
  function drawMenuBackground(ctx) {
    World.drawMenu(ctx, menuClock);
  }

  /* ---- Run lifecycle ---- */
  /** Roll the menu preview loadout and fill the specimen tags + seed chip. */
  function makePreview() {
    previewRun = Randomizer.run();
    const p = previewRun;
    dom['run-char'].textContent = p.character.name;
    dom['run-char-desc'].textContent = 'Perk — ' + p.character.perk.label
      + ': ' + p.character.perk.desc;
    dom['run-gun'].textContent = p.gun.name;
    dom['run-gun-desc'].textContent = p.gun.desc;
    dom['run-ability'].textContent = p.ability.name;
    dom['run-ability-desc'].textContent = p.ability.desc
      + ' Cooldown ' + p.ability.cooldown + ' s.';
    dom['run-seed'].textContent = p.seed;
    // specimen-tag swatches (ART.md §6): the rolled colors enter the chrome
    dom['slot-char'].style.setProperty('--swatch', p.character.color);
    dom['slot-gun'].style.setProperty('--swatch', p.gun.color);
    dom['slot-ability'].style.setProperty('--swatch', UI_ACCENT);
    dom['ability-btn'].setAttribute('aria-label',
      'Use ability: ' + p.ability.name + ' (E)');
    World.build(previewRun.map);  // menu backdrop
    updateHud();
  }

  /** Begin a run from the preview (full re-roll by SPEC §4). */
  function startRun() {
    run = previewRun || Randomizer.run();
    previewRun = null;
    player = new Entities.Player(run);
    World.build(run.map);  // cache this run's map render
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
    Controls.resetTouch();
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
    // The ship bursts into its own puddle (ART.md §5).
    Effects.splat(player.pos.x, player.pos.y, run.character.color);
    Effects.burst(player.pos.x, player.pos.y, run.character.color, 20);
    dom['final-score'].textContent = String(score);
    dom['final-best'].textContent = best > 0 ? String(best) : '';
    dom['final-waves'].textContent = String(wave);
    dom['over-summary'].textContent = 'Seed ' + run.seed + ' · '
      + run.character.name + ' with the ' + run.gun.name + ' · ' + run.ability.name;
    Effects.sfx.gameover();
    Effects.shake(SHAKE_GAMEOVER);
    updateHud();
    Engine.setState('gameover');
  }

  /** Return to the menu (callers roll a fresh preview first). */
  function toMenu() {
    Engine.setState('menu');
  }

  /* ---- Events & wiring ---- */
  /** Key handling: pause keys, ability key. */
  function onKey(data) {
    if (data.code === 'KeyP' || data.code === 'Escape') {
      Engine.togglePause();  // no-op outside playing/paused
      return;
    }
    if (data.code === 'KeyE' && Engine.state === 'playing') useAbility = true;
  }

  /** Engine state events, HUD/menu buttons, touch joystick tracking. */
  function bindEvents() {
    Engine.on('state:playing', () => {
      Controls.resetTouch();  // stale joystick state from before the pause
      hideOverlays();
    });
    Engine.on('state:paused', () => showOverlay('ov-pause'));
    Engine.on('state:menu', () => showOverlay('ov-menu'));
    Engine.on('state:gameover', () => showOverlay('ov-over'));
    Engine.on('key:down', onKey);

    bindClick('btn-start', startRun);
    bindClick('btn-reroll', makePreview);
    bindClick('btn-restart', () => { makePreview(); toMenu(); });
    bindClick('btn-restart-p', () => { makePreview(); startRun(); });
    bindClick('btn-menu-p', () => { makePreview(); toMenu(); });
    bindClick('btn-resume', () => Engine.togglePause());
    bindClick('btn-pause', () => Engine.togglePause());
    bindClick('btn-mute', () => {
      Effects.setMuted(!Effects.muted);
      if (!Effects.muted) Effects.sfx.uiClick();
    });
    dom['ability-btn'].addEventListener('click', () => { useAbility = true; });

    // All pointer/touch interpretation (joystick, aim mode) lives in Controls.
    Controls.bind(document.getElementById('game-canvas'));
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
          menuClock += dt;
          drawMenuBackground(ctx);
          Effects.update(dt);
          Effects.draw(ctx);
          break;
      }
    },
  };
})();

window.addEventListener('DOMContentLoaded', () => { Game.init(); });
