/**
 * Randomly Gunk — visual & audio effects: pooled particles, expanding rings,
 * floating texts, screen shake, vignette hit flash and a tiny WebAudio synth.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */
'use strict';

const Effects = (() => {
  /* ---- Tuning constants (SPEC §6.4 timings) ---- */
  const POOL_SIZE = 256;       // preallocated particle slots
  const RING_POOL_SIZE = 16;   // max simultaneous expanding rings
  const TEXT_POOL_SIZE = 16;   // max simultaneous floating texts
  const SPLAT_POOL_SIZE = 24;  // max simultaneous floor splat decals
  const SPLAT_LIFE = 4.5;      // s a splat stays on the floor
  const SPLAT_ALPHA = 0.3;     // starting splat opacity (flat fill, ART.md)
  const SPLAT_BLOBS = 5;       // overlapping blobs per splat
  const TAU = Math.PI * 2;     // full circle in radians

  const PARTICLE_SPEED_MIN = 40, PARTICLE_SPEED_MAX = 240;  // px/s initial speed
  const PARTICLE_LIFE_MIN = 0.35, PARTICLE_LIFE_MAX = 0.8;  // s
  const PARTICLE_SIZE_MIN = 1.5, PARTICLE_SIZE_MAX = 3.5;   // px radius
  const PARTICLE_DRAG = 3.2;       // exponential friction per second

  const RING_MAX_RADIUS = 48;   // px radius reached at end of life
  const RING_LIFE = 0.35;        // s expansion time
  const RING_LINE_WIDTH = 2.5;   // px stroke width

  const TEXT_RISE = 30;          // px risen over the lifetime
  const TEXT_LIFE = 0.8;         // s
  const TEXT_FONT = '700 14px ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace';

  const SHAKE_DECAY = 20;        // px/s linear decay of shake magnitude
  const FLASH_MS = 120;          // ms the #vignette flash stays on

  const MUTE_KEY = 'randomly-gunk-muted';
  const MUTE_LABEL_ON = 'On';    // visible label while unmuted
  const MUTE_LABEL_OFF = 'Off';  // visible label while muted

  const MAX_GAIN = 0.2;  // ceiling for any synth voice (spec)
  const ATTACK = 0.005;  // s envelope attack
  const TAIL = 0.02;     // s oscillator stop after envelope end

  /* ---- Synth voices (frequencies in Hz, durations in s) ---- */
  const VOICE_SHOOT = { f0: 880, f1: 220, dur: 0.08, type: 'square', gain: 0.1, delay: 0 };
  const VOICE_HIT = { f0: 300, f1: 150, dur: 0.07, type: 'square', gain: 0.12, delay: 0 };
  const VOICE_ENEMY_DIE = { f0: 420, f1: 60, dur: 0.2, type: 'sawtooth', gain: 0.14, delay: 0 };
  const VOICE_PLAYER_HURT = { f0: 140, f1: 55, dur: 0.28, type: 'sawtooth', gain: 0.2, delay: 0 };
  const VOICE_ABILITY = { f0: 300, f1: 900, dur: 0.18, type: 'sine', gain: 0.15, delay: 0 };
  const VOICE_GAMEOVER = [
    { f0: 392, f1: 392, dur: 0.22, type: 'triangle', gain: 0.18, delay: 0 },
    { f0: 311, f1: 311, dur: 0.22, type: 'triangle', gain: 0.18, delay: 0.24 },
    { f0: 233, f1: 196, dur: 0.42, type: 'triangle', gain: 0.18, delay: 0.48 }
  ];
  const VOICE_UI_CLICK = { f0: 660, f1: 660, dur: 0.05, type: 'square', gain: 0.08, delay: 0 };

  /* ---- Module state (pools preallocated once, then reused) ---- */
  const particles = [];      // pooled particle slots
  const freeParticles = [];  // free-slot index list for particles
  const rings = [];          // pooled ring slots
  const freeRings = [];      // free-slot index list for rings
  const texts = [];          // pooled floating-text slots
  const freeTexts = [];      // free-slot index list for texts
  const splats = [];         // pooled floor-splat slots
  const freeSplats = [];     // free-slot index list for splats

  let poolsReady = false;
  let inited = false;
  let shakeMag = 0;       // current shake magnitude, px
  let flashTimer = null;  // pending #vignette timeout id
  let vignetteEl = null;  // cached #vignette element
  let audioCtx = null;    // created only after the first user gesture

  /** Muted flag, read from localStorage once (private-mode safe, default false). */
  let muted = false;
  try {
    const stored = localStorage.getItem(MUTE_KEY);
    muted = stored === '1' || stored === 'true';
  } catch (e) {
    muted = false;
  }

  /** Preallocate all effect pools once (idempotent). */
  function ensurePools() {
    if (poolsReady) return;
    poolsReady = true;
    for (let i = 0; i < POOL_SIZE; i++) {
      particles.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 2, color: '#fff', active: false });
      freeParticles.push(i);
    }
    for (let i = 0; i < RING_POOL_SIZE; i++) {
      rings.push({ x: 0, y: 0, color: '#fff', t: 0, active: false });
      freeRings.push(i);
    }
    for (let i = 0; i < TEXT_POOL_SIZE; i++) {
      texts.push({ x: 0, y: 0, text: '', color: '#fff', t: 0, active: false });
      freeTexts.push(i);
    }
    for (let i = 0; i < SPLAT_POOL_SIZE; i++) {
      const blobs = [];
      for (let j = 0; j < SPLAT_BLOBS; j++) blobs.push({ ox: 0, oy: 0, r: 4 });
      splats.push({ x: 0, y: 0, color: '#fff', t: 0, active: false, blobs });
      freeSplats.push(i);
    }
  }

  /** Create the AudioContext lazily; only ever reached from a user gesture. */
  function unlockAudio() {
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (typeof AC === 'function') audioCtx = new AC();
      }
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch (e) {
      audioCtx = null; // audio can never take the game down
    }
  }

  /**
   * Play one synth voice (oscillator + gain envelope); no-op while muted or
   * before the AudioContext exists; never throws.
   * @param {{f0:number,f1:number,dur:number,type:string,gain:number,delay:number}} v voice
   */
  function playVoice(v) {
    if (muted || !audioCtx) return;
    try {
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      const t0 = audioCtx.currentTime + v.delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = v.type;
      osc.frequency.setValueAtTime(v.f0, t0);
      if (v.f1 !== v.f0) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, v.f1), t0 + v.dur);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.min(v.gain, MAX_GAIN), t0 + ATTACK);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + v.dur);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0);
      osc.stop(t0 + v.dur + TAIL);
    } catch (e) {
      /* audio failures are silently ignored */
    }
  }

  /** Sync the #mute-state label and #btn-mute aria-pressed; DOM writes only
   *  on change. The "Sound" word itself lives in the markup (SPEC §7). */
  function updateMuteButton() {
    const state = document.getElementById('mute-state');
    if (state) {
      const label = muted ? MUTE_LABEL_OFF : MUTE_LABEL_ON;
      if (state.textContent !== label) state.textContent = label;
    }
    const btn = document.getElementById('btn-mute');
    if (!btn) return;
    const pressed = muted ? 'true' : 'false';
    if (btn.getAttribute('aria-pressed') !== pressed) {
      btn.setAttribute('aria-pressed', pressed);
    }
  }

  /** Initialize effects: preallocate pools, subscribe once to Engine
   *  'first-interaction' (the only place an AudioContext gets created) and
   *  sync the mute button. Safe before audio unlock; idempotent. */
  function init() {
    if (inited) return;
    inited = true;
    ensurePools();
    try {
      Engine.on('first-interaction', unlockAudio);
    } catch (e) {
      /* Engine unavailable: audio simply stays locked off */
    }
    updateMuteButton();
  }

  /** Advance live effects by dt: particle velocity with friction, life decay
   *  and fade, ring/text progress, shake decay; dead slots return to pools.
   * @param {number} dt delta time in seconds */
  function update(dt) {
    const drag = Math.exp(-PARTICLE_DRAG * dt);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        freeParticles.push(i);
        continue;
      }
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      if (!r.active) continue;
      r.t += dt;
      if (r.t >= RING_LIFE) {
        r.active = false;
        freeRings.push(i);
      }
    }
    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      if (!t.active) continue;
      t.t += dt;
      if (t.t >= TEXT_LIFE) {
        t.active = false;
        freeTexts.push(i);
      }
    }
    for (let i = 0; i < splats.length; i++) {
      const s = splats[i];
      if (!s.active) continue;
      s.t += dt;
      if (s.t >= SPLAT_LIFE) {
        s.active = false;
        freeSplats.push(i);
      }
    }
    if (shakeMag > 0) shakeMag = Math.max(0, shakeMag - SHAKE_DECAY * dt);
  }

  /** Draw all effects AFTER the world (Game calls it): particles as fading
   *  circles, rings as expanding strokes, floating texts rising and fading.
   * @param {CanvasRenderingContext2D} ctx canvas 2D context (world coords) */
  function draw(ctx) {
    ctx.save();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p.active) continue;
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, TAU);
      ctx.fill();
    }
    ctx.lineWidth = RING_LINE_WIDTH;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      if (!r.active) continue;
      const k = r.t / RING_LIFE; // 0..1 progress
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.strokeStyle = r.color;
      ctx.beginPath();
      ctx.arc(r.x, r.y, RING_MAX_RADIUS * k, 0, TAU);
      ctx.stroke();
    }
    if (texts.length > 0) {
      ctx.font = TEXT_FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < texts.length; i++) {
        const t = texts[i];
        if (!t.active) continue;
        const k = t.t / TEXT_LIFE; // 0..1 progress
        ctx.globalAlpha = Math.max(0, 1 - k);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, t.x, t.y - TEXT_RISE * k);
      }
    }
    ctx.restore();
  }

  /** Draw the FLOOR layer (Game calls it BEFORE entities): splat decals —
   *  flat, fading puddles where gunks died (ART.md §5).
   *  @param {CanvasRenderingContext2D} ctx canvas 2d context (world coords) */
  function drawFloor(ctx) {
    ctx.save();
    for (let i = 0; i < splats.length; i++) {
      const s = splats[i];
      if (!s.active) continue;
      const k = s.t / SPLAT_LIFE;  // 0..1 progress
      ctx.globalAlpha = SPLAT_ALPHA * Math.pow(1 - k, 1.5);
      ctx.fillStyle = s.color;
      for (const b of s.blobs) {
        ctx.beginPath();
        ctx.arc(s.x + b.ox, s.y + b.oy, b.r, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Spawn one pooled floor splat at (x, y): a puddle of SPLAT_BLOBS flat
   *  circles (cosmetic rng offsets, STANDARD §8) fading out over ~4.5 s.
   *  @param {number} x world x @param {number} y world y
   *  @param {string} color CSS color */
  function splat(x, y, color) {
    ensurePools();
    const idx = freeSplats.pop();
    if (idx === undefined) return; // pool exhausted: oldest splat keeps fading
    const s = splats[idx];
    s.x = x;
    s.y = y;
    s.color = color;
    s.t = 0;
    s.active = true;
    for (const b of s.blobs) {
      b.ox = (Math.random() * 2 - 1) * 14;
      b.oy = (Math.random() * 2 - 1) * 10;
      b.r = 3 + Math.random() * 7;
    }
  }

  /** Spawn n pooled particles at (x, y) in random directions with random
   *  speeds, sizes and lifetimes (cosmetic; capped by the pool size).
   * @param {number} x world x
   * @param {number} y world y
   * @param {string} color CSS color
   * @param {number} [n=12] particle count */
  function burst(x, y, color, n = 12) {
    ensurePools();
    for (let i = 0; i < n; i++) {
      const idx = freeParticles.pop();
      if (idx === undefined) return; // pool exhausted
      const p = particles[idx];
      const ang = Math.random() * TAU;
      const spd = PARTICLE_SPEED_MIN + Math.random() * (PARTICLE_SPEED_MAX - PARTICLE_SPEED_MIN);
      p.x = x;
      p.y = y;
      p.vx = Math.cos(ang) * spd;
      p.vy = Math.sin(ang) * spd;
      p.maxLife = PARTICLE_LIFE_MIN + Math.random() * (PARTICLE_LIFE_MAX - PARTICLE_LIFE_MIN);
      p.life = p.maxLife;
      p.size = PARTICLE_SIZE_MIN + Math.random() * (PARTICLE_SIZE_MAX - PARTICLE_SIZE_MIN);
      p.color = color;
      p.active = true;
    }
  }

  /** Spawn one expanding ring at (x, y), growing ~0 to RING_MAX_RADIUS px
   *  over RING_LIFE seconds. @param {number} x @param {number} y
   *  @param {string} color CSS color */
  function ring(x, y, color) {
    ensurePools();
    const idx = freeRings.pop();
    if (idx === undefined) return; // pool exhausted
    const r = rings[idx];
    r.x = x;
    r.y = y;
    r.color = color;
    r.t = 0;
    r.active = true;
  }

  /** Show a floating text at (x, y) that rises TEXT_RISE px and fades out
   *  over TEXT_LIFE seconds.
   * @param {number} x world x
   * @param {number} y world y
   * @param {string} text label to display
   * @param {string} color CSS color */
  function floatText(x, y, text, color) {
    ensurePools();
    const idx = freeTexts.pop();
    if (idx === undefined) return; // pool exhausted
    const t = texts[idx];
    t.x = x;
    t.y = y;
    t.text = String(text);
    t.color = color;
    t.t = 0;
    t.active = true;
  }

  /** Register a screen shake of mag px (cosmetic Math.random jitter is
   *  allowed by STANDARD §8); no-op when Engine.reducedMotion is set.
   * @param {number} mag shake magnitude in px */
  function shake(mag) {
    if (typeof Engine !== 'undefined' && Engine.reducedMotion) return;
    if (mag > shakeMag) shakeMag = mag;
  }

  /** Save ctx state and translate by jitter within ±shakeMag (call before
   *  world drawing; pairs with endShake).
   * @param {CanvasRenderingContext2D} ctx canvas 2D context */
  function applyShake(ctx) {
    ctx.save();
    if (shakeMag > 0) {
      ctx.translate((Math.random() * 2 - 1) * shakeMag, (Math.random() * 2 - 1) * shakeMag);
    }
  }

  /** Restore the ctx state saved by applyShake.
   * @param {CanvasRenderingContext2D} ctx canvas 2D context */
  function endShake(ctx) {
    ctx.restore();
  }

  /** Flash the #vignette element (adds class 'on') for FLASH_MS ms; guards
   *  a missing element and re-arms the timer safely on repeated hits. */
  function hitFlash() {
    if (!vignetteEl) vignetteEl = document.getElementById('vignette');
    if (!vignetteEl) return;
    if (flashTimer !== null) clearTimeout(flashTimer);
    vignetteEl.classList.add('on');
    flashTimer = setTimeout(() => {
      flashTimer = null;
      if (vignetteEl) vignetteEl.classList.remove('on');
    }, FLASH_MS);
  }

  /** Set the mute state, persist it under 'randomly-gunk-muted' (try/catch,
   *  private-mode safe) and update #btn-mute (aria-pressed + visible label).
   * @param {boolean} m true to mute */
  function setMuted(m) {
    muted = !!m;
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch (e) {
      /* private mode: keep the runtime flag only */
    }
    updateMuteButton();
  }

  /* ---- Public API (SPEC §6.4) ---- */
  return {
    /** True while sound is muted (persisted); assigning also persists. */
    get muted() { return muted; },
    set muted(m) { setMuted(m); },
    init,
    update,
    draw,
    drawFloor,
    splat,
    burst,
    ring,
    floatText,
    shake,
    applyShake,
    endShake,
    hitFlash,
    setMuted,
    /** Tiny WebAudio synth; every call is a safe no-op while muted or before
     *  the AudioContext exists. */
    sfx: {
      /** Short high blip for the player firing. */
      shoot() { playVoice(VOICE_SHOOT); },
      /** Short thud when an enemy is struck. */
      hit() { playVoice(VOICE_HIT); },
      /** Descending zap when a gunk dies. */
      enemyDie() { playVoice(VOICE_ENEMY_DIE); },
      /** Harsh low tone when the player takes a 50-damage hit. */
      playerHurt() { playVoice(VOICE_PLAYER_HURT); },
      /** Rising sweep when the ability activates. */
      ability() { playVoice(VOICE_ABILITY); },
      /** Three descending notes on game over. */
      gameover() {
        for (let i = 0; i < VOICE_GAMEOVER.length; i++) playVoice(VOICE_GAMEOVER[i]);
      },
      /** Tiny click for UI buttons. */
      uiClick() { playVoice(VOICE_UI_CLICK); }
    }
  };
})();
