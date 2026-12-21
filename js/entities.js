/**
 * Randomly Gunk — gameplay entities: the player, gunk enemies and bullets,
 * plus axis-separated circle movement that slides on obstacle rects.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */
'use strict';

const Entities = (() => {
  /* ---- Tuning constants (SPEC §8) ---- */
  const TAU = Math.PI * 2, DEG2RAD = Math.PI / 180, EPSILON = 1e-6;
  // Player (Design.md: health 100, every hit exactly 50, i-frames 1.2 s)
  const PLAYER_BASE_SPEED = 215, PLAYER_BASE_RADIUS = 14, PLAYER_SMALL_RADIUS = 11;
  const PLAYER_MAX_HEALTH = 100, PLAYER_HIT_DAMAGE = 50, PLAYER_IFRAMES = 1.2;
  const PERK_SPEED_MULT = 1.15, PERK_FIRERATE_MULT = 1.25, PERK_AGILE_MULT = 0.75;
  const BLINK_INTERVAL = 0.1, GHOST_ALPHA = 0.45, MUZZLE_GAP = 6, BARREL_WIDTH = 3;
  const BARREL_INSET = 0.3, SHIELD_RING_GAP = 4, SHIELD_RING_WIDTH = 2;
  const SHIELD_RING_COLOR = '#c8f542';  // acid accent: matches the ability chip (ART.md §2)
  // Flat layered shading (ART.md §3-4): no gradients on entities
  const VISOR_SCALE = 0.42, VISOR_GLINT = 0.09, BODY_LIGHT_ALPHA = 0.2;
  const BODY_SPEC_ALPHA = 0.75, BODY_OUTLINE_WIDTH = 2, THRUST_FLICKER_HZ = 30;
  // Gunk goo rendering (ART.md §4)
  const GUNK_SPAWN_T = 0.3;              // spawn scale-in duration, s
  const GUNK_BLOB_POINTS = 12;           // silhouette samples around the blob
  const GUNK_BLOB_AMP1 = 0.06, GUNK_BLOB_W1 = 3;  // silhouette harmonics
  const GUNK_BLOB_AMP2 = 0.04, GUNK_BLOB_W2 = 2;
  const GUNK_PUPIL_SIZE = 0.45, GUNK_PUPIL_SHIFT = 0.35;  // of eye radius
  const GUNK_PUPIL_COLOR = '#141a20';
  const GUNK_BLINK_PERIOD = 3.7, GUNK_BLINK_T = 0.14;    // s
  const GUNK_LIGHT_ALPHA = 0.22, GUNK_SPEC_ALPHA = 0.75;
  // Abilities
  const DASH_DISTANCE = 160, SHIELD_DURATION = 2.5, SLOWMO_DURATION = 3, GHOST_DURATION = 2;
  // Bullets
  const BULLET_LIFE = 2.2, BULLET_WORLD_MARGIN = 20;
  const BULLET_TAIL = 11, BULLET_TAIL_ALPHA = 0.35;   // motion streak, px
  const BULLET_CORE_R = 0.4, BULLET_CORE_ALPHA = 0.7; // light core dot
  // Prebuilt rgba strings, placed after every alpha they use (STANDARD §6:
  // no per-frame string building in draw paths)
  const BODY_LIGHT_FILL = 'rgba(255,255,255,' + BODY_LIGHT_ALPHA + ')';
  const BODY_SPEC_FILL = 'rgba(255,255,255,' + BODY_SPEC_ALPHA + ')';
  const GUNK_LIGHT_FILL = 'rgba(255,255,255,' + GUNK_LIGHT_ALPHA + ')';
  const GUNK_SPEC_FILL = 'rgba(255,255,255,' + GUNK_SPEC_ALPHA + ')';
  const BULLET_CORE_FILL = 'rgba(255,255,255,' + BULLET_CORE_ALPHA + ')';
  // Gunks
  const GUNK_ENTRY_FIRE_MIN = 1, GUNK_ENTRY_FIRE_MAX = 2.5;  // s, staggered entry
  const GUNK_STEER_BAND = 30, GUNK_ORBIT_FLIP_RATE = 0.2;    // px, flips/s
  const GUNK_ORBIT_DIR_CHANCE = 0.5;   // initial orbit direction coin flip
  const GUNK_AIM_JITTER_DEG = 4, GUNK_SPREAD3_STEP_DEG = 8;  // degrees
  const GUNK_BURST_GAP = 0.09, GUNK_RING_COUNT = 8, GUNK_RING_SPEED_MULT = 0.6;  // burst3 spans 0.18 s total
  const GUNK_BULLET_RADIUS = 5, GUNK_HIT_FLASH_T = 0.12;      // px, s
  const GUNK_WOBBLE_K = 6, GUNK_WOBBLE_AMP = 2, GUNK_WOBBLE_MIN_R = 2;
  const GUNK_EYE_FORWARD = 0.35, GUNK_EYE_SIDE = 0.42, GUNK_EYE_SIZE = 0.22;
  const GUNK_EYE_COLOR = '#ffffff', GUNK_FLASH_COLOR = 'rgba(255, 255, 255, 0.65)';
  // Shapes
  const STAR_POINTS = 5, STAR_INNER_RATIO = 0.5;
  const PLAYER_TIMER_KEYS = ['invuln', 'shieldT', 'ghostT', 'slowmoT', 'abilityCdRemaining'];
  const EMPTY_RECTS = [];   // moveCircle default obstacles
  const PLAYER_START = { x: Engine.W / 2, y: Engine.H / 2 };  // world center

  /* ---- Module-local helpers ---- */
  /** True when the circle (x, y, r) intersects any rect {x, y, w, h}. */
  function circleHitsRects(x, y, r, rects) {
    for (let i = 0; i < rects.length; i++) {
      if (Engine.utils.circleRect(x, y, r, rects[i])) return true;
    }
    return false;
  }

  /** Fills a circle at (x, y) with radius `r` in `color`. */
  function fillCircle(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  /** Multiply a #rrggbb color by k (<1 darkens); unknown colors pass through.
   *  Results are memoized — colors come from fixed palettes, so the cache
   *  stays tiny and no strings are rebuilt per frame (STANDARD §6).
   *  @param {string} hex #rrggbb color @param {number} k multiplier */
  const shadeCache = new Map();

  function shade(hex, k) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
    const key = hex + '|' + k;
    const hit = shadeCache.get(key);
    if (hit) return hit;
    const n = parseInt(hex.slice(1), 16);
    const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
    const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
    const b = Math.min(255, Math.round((n & 255) * k));
    const rgb = 'rgb(' + r + ',' + g + ',' + b + ')';
    if (shadeCache.size >= 128) shadeCache.clear();  // hard bound
    shadeCache.set(key, rgb);
    return rgb;
  }

  /** Ease-out-back curve: 0 → 1 with a small overshoot (spawn pops). */
  function easeOutBack(t) {
    const c1 = 1.70158, c3 = c1 + 1, p = t - 1;
    return 1 + c3 * p * p * p + c1 * p * p;
  }

  /** Fills the triangle (x1,y1)-(x2,y2)-(x3,y3) in `color`. */
  function tri(ctx, x1, y1, x2, y2, x3, y3, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fill();
  }

  /** Moves an entity ({pos, radius, _circle}) via moveCircle, syncing pos. */
  function slidePos(ent, dx, dy, obstacles) {
    ent._circle.x = ent.pos.x;
    ent._circle.y = ent.pos.y;
    moveCircle(ent._circle, dx, dy, obstacles);
    ent.pos.x = ent._circle.x;
    ent.pos.y = ent._circle.y;
  }

  /** Begins a closed polygon path — regular, or starred when innerR > 0. */
  function tracePoly(ctx, x, y, r, sides, start, innerR) {
    const steps = innerR > 0 ? sides * 2 : sides;
    for (let i = 0; i < steps; i++) {
      const a = start + (i * TAU) / steps;
      const rr = innerR > 0 && i % 2 === 1 ? innerR : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  /** Begins the character shape path; unknown shapes fall back to circle. */
  function traceShape(ctx, shape, x, y, r) {
    ctx.beginPath();
    if (shape === 'square') tracePoly(ctx, x, y, r, 4, -Math.PI / 4);
    else if (shape === 'triangle') tracePoly(ctx, x, y, r, 3, -Math.PI / 2);
    else if (shape === 'diamond') tracePoly(ctx, x, y, r, 4, -Math.PI / 2);
    else if (shape === 'star') tracePoly(ctx, x, y, r, STAR_POINTS, -Math.PI / 2, r * STAR_INNER_RATIO);
    else ctx.arc(x, y, r, 0, TAU);
  }

  /* ---- Movement (public API) ---- */
  /**
   * Moves a circle by (dx, dy) with axis-separated sliding against obstacle
   * rects, then clamps it inside the world bounds. Writes the result back
   * into `ent` and returns it.
   * @param {{x: number, y: number, radius: number}} ent circle to move
   * @param {number} dx horizontal step (px)
   * @param {number} dy vertical step (px)
   * @param {Array<{x: number, y: number, w: number, h: number}>} [obstacles]
   * @returns {{x: number, y: number}} the new position
   */
  function moveCircle(ent, dx, dy, obstacles) {
    const rects = obstacles || EMPTY_RECTS;
    const r = ent.radius;
    let x = ent.x + dx;
    if (circleHitsRects(x, ent.y, r, rects)) x = ent.x;  // blocked on x: revert
    let y = ent.y + dy;
    if (circleHitsRects(x, y, r, rects)) y = ent.y;      // blocked on y: revert
    ent.x = Engine.utils.clamp(x, r, Engine.W - r);
    ent.y = Engine.utils.clamp(y, r, Engine.H - r);
    return ent;  // callers read .x/.y; avoids a per-call allocation
  }

  /* ---- Player ---- */
  /** The player: rolled loadout, movement, firing, abilities, fixed 50-dmg hits. */
  class Player {
    /** @param {object} run a Randomizer.run() result (character, gun, ability). */
    constructor(run) {
      const perkId = run.character.perk ? run.character.perk.id : null;
      const has = (id) => perkId === id;
      this.character = run.character; this.gun = run.gun; this.ability = run.ability;
      this.pos = { x: PLAYER_START.x, y: PLAYER_START.y };
      this.radius = has('small') ? PLAYER_SMALL_RADIUS : PLAYER_BASE_RADIUS;
      this.speed = PLAYER_BASE_SPEED * (has('speed') ? PERK_SPEED_MULT : 1);
      this.effectiveFireRate = run.gun.fireRate * (has('firerate') ? PERK_FIRERATE_MULT : 1);
      this.effectiveAbilityCd = run.ability.cooldown * (has('agile') ? PERK_AGILE_MULT : 1);
      this.health = this.maxHealth = PLAYER_MAX_HEALTH;
      this.fireCd = this.abilityCdRemaining = 0;  // shot + ability cooldowns (s)
      this.invuln = this.shieldT = this.ghostT = this.slowmoT = 0;
      this.repulsePulse = false;  // set once by 'repel'; Game consumes & resets
      this.lastAim = { x: 1, y: 0 }; this.animT = 0;  // aim + blink clock
      this.lastMove = { x: 0, y: -1 }; this.moving = false;  // thruster state
      this._circle = { x: 0, y: 0, radius: this.radius };  // moveCircle scratch
    }

    /** True when health reached 0. */
    get died() { return this.health <= 0; }

    /** True when the ability can be activated now. */
    get abilityReady() { return this.abilityCdRemaining <= 0; }

    /** The perk-adjusted cooldown, for HUD progress meters. */
    get abilityCdTotal() { return this.effectiveAbilityCd; }

    /** True while slowmo is active (Game maps this onto Engine.timeScale). */
    get slowmoActive() { return this.slowmoT > 0; }

    /** True while ghosting: enemy bullets pass through instead of vanishing. */
    get ghostActive() { return this.ghostT > 0; }

    /**
     * Advances the player one step: movement, aim, firing, ability, timers.
     * @param {number} dt capped, time-scaled seconds
     * @param {object} env { move:{x,y}, aim:{x,y}, firing, useAbility,
     *   enemies, obstacles, spawnBullet(b), time }
     */
    update(dt, env) {
      this.animT += dt;
      const mv = env.move, mlen = Math.hypot(mv.x, mv.y);
      this.moving = mlen >= EPSILON;
      if (this.moving) {  // direction from mv, analog magnitude kept
        this.lastMove.x = mv.x / mlen;
        this.lastMove.y = mv.y / mlen;
        const step = this.speed * dt * Math.min(1, mlen);
        slidePos(this, (mv.x / mlen) * step, (mv.y / mlen) * step, env.obstacles);
      }
      const aim = env.aim, alen = Math.hypot(aim.x, aim.y);
      if (alen >= EPSILON) {  // store normalized aim in lastAim
        this.lastAim.x = aim.x / alen;
        this.lastAim.y = aim.y / alen;
      }
      this._fire(dt, env);
      if (env.useAbility && this.abilityCdRemaining <= 0) this._useAbility(env);
      for (const k of PLAYER_TIMER_KEYS) this[k] = Math.max(0, this[k] - dt);
    }

    // Ticks the fire cooldown and, while firing, spawns a gun volley.
    _fire(dt, env) {
      const interval = 1 / this.effectiveFireRate;
      this.fireCd -= dt;
      if (this.fireCd < -interval) this.fireCd = -interval;  // huge-dt clamp
      if (!env.firing || this.fireCd > 0) return;
      const gun = this.gun, v = gun.bulletSpeed;
      const count = Math.max(1, gun.bulletCount || 1);
      const stepA = count > 1 ? ((gun.spread || 0) * DEG2RAD) / (count - 1) : 0;
      const base = Math.atan2(this.lastAim.y, this.lastAim.x);
      const mx = this.pos.x + this.lastAim.x * (this.radius + MUZZLE_GAP);
      const my = this.pos.y + this.lastAim.y * (this.radius + MUZZLE_GAP);
      for (let i = 0; i < count; i++) {
        const a = base + (i - (count - 1) / 2) * stepA;
        env.spawnBullet(new Entities.Bullet({ x: mx, y: my,
          vx: Math.cos(a) * v, vy: Math.sin(a) * v,
          r: gun.bulletSize, dmg: gun.damage, color: gun.color,
          fromPlayer: true, life: BULLET_LIFE }));
      }
      this.fireCd = Math.max(this.fireCd + interval, interval);  // no double shot after idle
    }

    // Activates the rolled ability by id and starts its cooldown.
    _useAbility(env) {
      const id = this.ability.id;
      if (id === 'dash') {
        const mv = env.move, len = Math.hypot(mv.x, mv.y);
        const dir = len >= EPSILON ? { x: mv.x / len, y: mv.y / len } : this.lastAim;
        slidePos(this, dir.x * DASH_DISTANCE, dir.y * DASH_DISTANCE, env.obstacles);
      } else if (id === 'shield') this.shieldT = SHIELD_DURATION;
      else if (id === 'slowmo') this.slowmoT = SLOWMO_DURATION;
      else if (id === 'ghost') this.ghostT = GHOST_DURATION;
      else if (id === 'repel') this.repulsePulse = true;
      this.abilityCdRemaining = this.effectiveAbilityCd;
    }

    /**
     * Applies one incoming hit.
     * @param {number} [dmg] API compatibility only; Design.md fixes every
     *   player hit at exactly 50, so the value never alters the damage.
     * @returns {{blocked: boolean, health: number}} blocked=true while
     *   invulnerable (invuln/shield/ghost); a real hit costs exactly 50
     *   health and starts 1.2 s of invulnerability.
     */
    hit(dmg = PLAYER_HIT_DAMAGE) {
      if (this.invuln > 0 || this.shieldT > 0 || this.ghostT > 0) {
        return { blocked: true, health: this.health };
      }
      this.health = Math.max(0, this.health - PLAYER_HIT_DAMAGE);
      this.invuln = PLAYER_IFRAMES;
      return { blocked: false, health: this.health };
    }

    /** Draws the ship (ART.md §4): flat body with layered shading, aim
     * visor, barrel capsule, thruster flame while moving, shield ring, ghost
     * outline and i-frame blink.
     * @param {CanvasRenderingContext2D} ctx */
    draw(ctx) {
      if (this.invuln > 0 && Math.floor(this.animT / BLINK_INTERVAL) % 2 === 1) {
        return;  // blink: hidden phase (~100 ms each)
      }
      const prevAlpha = ctx.globalAlpha;
      if (this.ghostT > 0) ctx.globalAlpha = prevAlpha * GHOST_ALPHA;
      const { x, y } = this.pos, ax = this.lastAim.x, ay = this.lastAim.y;
      const rr = this.radius, c = this.character.color;

      // Thruster: two flat flame triangles behind the movement direction.
      if (this.moving) {
        const fx = -this.lastMove.x, fy = -this.lastMove.y;   // backwards
        const px = -fy, py = fx;                              // perpendicular
        const flick = 0.7 + Math.sin(this.animT * THRUST_FLICKER_HZ) * 0.3;
        const bx = x + fx * (rr + 2), by = y + fy * (rr + 2);
        tri(ctx, bx + px * rr * 0.4, by + py * rr * 0.4,
          bx - px * rr * 0.4, by - py * rr * 0.4,
          bx + fx * rr * (1.0 + 0.6 * flick), by + fy * rr * (1.0 + 0.6 * flick),
          '#ff8a3d');
        tri(ctx, bx + px * rr * 0.22, by + py * rr * 0.22,
          bx - px * rr * 0.22, by - py * rr * 0.22,
          bx + fx * rr * (0.7 + 0.4 * flick), by + fy * rr * (0.7 + 0.4 * flick),
          '#ffd23e');
      }

      // Body: flat fill + dark outline + clipped light crescent + glint.
      traceShape(ctx, this.character.shape, x, y, rr);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = BODY_OUTLINE_WIDTH;
      ctx.strokeStyle = shade(c, 0.55);
      ctx.stroke();
      ctx.save();
      traceShape(ctx, this.character.shape, x, y, rr);
      ctx.clip();
      ctx.fillStyle = BODY_LIGHT_FILL;
      ctx.beginPath();
      ctx.arc(x - rr * 0.55, y - rr * 0.55, rr * 1.25, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Visor: dark dome aimed at the cursor, with a light glint.
      const vx = x + ax * rr * 0.28, vy = y + ay * rr * 0.28;
      fillCircle(ctx, vx, vy, rr * VISOR_SCALE, '#10161d');
      fillCircle(ctx, vx - rr * VISOR_GLINT, vy - rr * VISOR_GLINT,
        rr * VISOR_GLINT * 0.7, BODY_SPEC_FILL);

      // Barrel: capsule in the gun color over a darker under-stroke.
      ctx.lineCap = 'round';
      ctx.strokeStyle = shade(this.gun.color, 0.55);
      ctx.lineWidth = BARREL_WIDTH + 2;
      ctx.beginPath();
      ctx.moveTo(x + ax * rr * BARREL_INSET, y + ay * rr * BARREL_INSET);
      ctx.lineTo(x + ax * (rr + MUZZLE_GAP), y + ay * (rr + MUZZLE_GAP));
      ctx.stroke();
      ctx.strokeStyle = this.gun.color;
      ctx.lineWidth = BARREL_WIDTH;
      ctx.beginPath();
      ctx.moveTo(x + ax * rr * BARREL_INSET, y + ay * rr * BARREL_INSET);
      ctx.lineTo(x + ax * (rr + MUZZLE_GAP), y + ay * (rr + MUZZLE_GAP));
      ctx.stroke();
      ctx.lineCap = 'butt';

      ctx.globalAlpha = prevAlpha;
      if (this.shieldT > 0) {
        ctx.strokeStyle = SHIELD_RING_COLOR;
        ctx.lineWidth = SHIELD_RING_WIDTH;
        ctx.globalAlpha = 0.7 + Math.sin(this.animT * 10) * 0.2;  // gentle pulse
        ctx.beginPath();
        ctx.arc(x, y, rr + SHIELD_RING_GAP, 0, TAU);
        ctx.stroke();
        ctx.globalAlpha = prevAlpha;
      }
      if (this.ghostT > 0) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#9fb0bb';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, rr + 3, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  /* ---- Gunk (enemy) ---- */
  /** One gunk enemy: orbits the player at keepDist and fires its pattern. */
  class Gunk {
    /**
     * @param {object} type a Randomizer.enemyType() roll
     * @param {number} x spawn x (px)
     * @param {number} y spawn y (px)
     * @param {number} statMult wave multiplier for speed and fire rate
     * @param {Randomizer.Rng} rng run rng (entry delay, orbit drift, aim)
     */
    constructor(type, x, y, statMult, rng) {
      this.type = type; this.rng = rng; this.pos = { x, y };
      this.radius = type.radius; this.hp = type.hp;
      this.speed = type.speed * statMult; this.fireRate = type.fireRate * statMult;
      this.fireCd = rng.range(GUNK_ENTRY_FIRE_MIN, GUNK_ENTRY_FIRE_MAX);
      this.orbitDir = rng.chance(GUNK_ORBIT_DIR_CHANCE) ? 1 : -1;
      this.wobblePhase = rng.range(0, TAU);
      this.hitFlashT = 0; this.spawnT = 0; this.burstQueue = [];  // timers
      this.lastPlayerDir = { x: 1, y: 0 }; this.animT = 0;  // eye dir + clock
      this._circle = { x: 0, y: 0, radius: this.radius };  // moveCircle scratch
    }

    /**
     * Advances the gunk one step: steering, firing, hit-flash timer.
     * @param {number} dt capped, time-scaled seconds
     * @param {object} env { player:{x,y}, obstacles, spawnBullet(b), time }
     */
    update(dt, env) {
      this.animT += dt;
      this.spawnT += dt;
      this._steer(dt, env);
      this._fire(dt, env);
      this.hitFlashT = Math.max(0, this.hitFlashT - dt);
    }

    // Approaches / retreats / orbits the player, sliding via moveCircle.
    _steer(dt, env) {
      const p = env.player;
      let dx = p.x - this.pos.x, dy = p.y - this.pos.y;
      const d = Math.hypot(dx, dy) || 1;  // avoid division by zero
      dx /= d; dy /= d;
      this.lastPlayerDir.x = dx; this.lastPlayerDir.y = dy;
      let sx = dx, sy = dy;  // default: approach the player
      const keep = this.type.keepDist;
      if (d < keep - GUNK_STEER_BAND) { sx = -dx; sy = -dy; }  // too close: back off
      else if (d <= keep + GUNK_STEER_BAND) {
        if (this.rng.chance(dt * GUNK_ORBIT_FLIP_RATE)) this.orbitDir *= -1;
        sx = -dy * this.orbitDir; sy = dx * this.orbitDir;  // orbit sideways
      }
      const step = this.speed * dt;
      slidePos(this, sx * step, sy * step, env.obstacles);
    }

    // Ticks the fire cooldown, drains the burst queue, starts new volleys.
    _fire(dt, env) {
      this.fireCd -= dt;
      for (let i = 0; i < this.burstQueue.length; i++) this.burstQueue[i] -= dt;
      while (this.burstQueue.length > 0 && this.burstQueue[0] <= 0) {
        this._spawnAimed(env, this._aimAngle(env));  // re-aimed per burst shot
        this.burstQueue.shift();
      }
      if (this.fireCd <= 0 && this.burstQueue.length === 0) {
        this._startVolley(env);
        this.fireCd = 1 / this.fireRate;
      }
    }

    // Angle to the player with ±GUNK_AIM_JITTER_DEG of rng inaccuracy.
    _aimAngle(env) {
      const p = env.player;
      const base = Math.atan2(p.y - this.pos.y, p.x - this.pos.x);
      const jitter = this.rng.range(-GUNK_AIM_JITTER_DEG, GUNK_AIM_JITTER_DEG);
      return base + jitter * DEG2RAD;
    }

    // Starts one volley of the type's pattern (aimed/spread3/burst3/ring8).
    _startVolley(env) {
      const pattern = this.type.pattern;
      if (pattern === 'spread3') {
        const base = this._aimAngle(env);
        for (let i = -1; i <= 1; i++) {
          this._spawnAimed(env, base + i * GUNK_SPREAD3_STEP_DEG * DEG2RAD);
        }
      } else if (pattern === 'burst3') {
        this.burstQueue = [0, GUNK_BURST_GAP, GUNK_BURST_GAP * 2];  // fired later
      } else if (pattern === 'ring8') {
        const base = this._aimAngle(env), v = this.type.bulletSpeed * GUNK_RING_SPEED_MULT;
        for (let i = 0; i < GUNK_RING_COUNT; i++) {
          const a = base + (i * TAU) / GUNK_RING_COUNT;
          this._spawnBullet(env, Math.cos(a) * v, Math.sin(a) * v);
        }
      } else {  // 'aimed' (safe default for unknown pattern ids)
        this._spawnAimed(env, this._aimAngle(env));
      }
    }

    // Spawns one bullet along `angle` at the type's full bullet speed.
    _spawnAimed(env, angle) {
      const v = this.type.bulletSpeed;
      this._spawnBullet(env, Math.cos(angle) * v, Math.sin(angle) * v);
    }

    // Spawns one enemy bullet (always 50 damage, Design.md) at the gunk pos.
    _spawnBullet(env, vx, vy) {
      env.spawnBullet(new Entities.Bullet({ x: this.pos.x, y: this.pos.y, vx, vy,
        r: GUNK_BULLET_RADIUS, dmg: PLAYER_HIT_DAMAGE, color: this.type.color,
        fromPlayer: false, life: BULLET_LIFE }));
    }

    /**
     * Applies damage from a player bullet.
     * @param {number} dmg gun damage (1–3 vs enemy hp)
     * @returns {boolean} true when the gunk died (hp <= 0).
     */
    hit(dmg) {
      this.hp -= dmg;
      this.hitFlashT = GUNK_HIT_FLASH_T;
      return this.hp <= 0;
    }

    /** Draws a gooey specimen (ART.md §4): wobbling two-harmonic blob with a
     * dark outline, light crescent, glint, hanging drips, player-tracking
     * pupils, an occasional blink, a spawn pop and a hit flash.
     * @param {CanvasRenderingContext2D} ctx */
    draw(ctx) {
      const pop = this.spawnT < GUNK_SPAWN_T
        ? Math.max(0, easeOutBack(this.spawnT / GUNK_SPAWN_T)) : 1;
      const wobble = Math.sin(this.animT * GUNK_WOBBLE_K + this.wobblePhase);
      const r = Math.max(GUNK_WOBBLE_MIN_R, this.radius + wobble * GUNK_WOBBLE_AMP) * pop;
      const x = this.pos.x, y = this.pos.y, c = this.type.color;

      // Drips: two dark beads hanging under the body, slowly bobbing.
      const dripBob = Math.sin(this.animT * 2 + this.wobblePhase) * 1.5;
      fillCircle(ctx, x - r * 0.45, y + r * 0.78 + dripBob, r * 0.18, shade(c, 0.8));
      fillCircle(ctx, x + r * 0.34, y + r * 0.72 - dripBob * 0.7, r * 0.13, shade(c, 0.8));

      // Body: closed two-harmonic silhouette, then flat layered shading. The
      // path stays current across fill/stroke, so clip() reuses it directly.
      ctx.beginPath();
      for (let i = 0; i <= GUNK_BLOB_POINTS; i++) {
        const a = (i / GUNK_BLOB_POINTS) * TAU;
        const rr = r * (1 + GUNK_BLOB_AMP1 * Math.sin(a * 3 + this.animT * GUNK_BLOB_W1 + this.wobblePhase)
          + GUNK_BLOB_AMP2 * Math.sin(a * 5 - this.animT * GUNK_BLOB_W2));
        const bx = x + Math.cos(a) * rr, by = y + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(bx, by); else ctx.lineTo(bx, by);
      }
      ctx.closePath();
      ctx.fillStyle = c;
      ctx.fill();
      ctx.lineWidth = BODY_OUTLINE_WIDTH;
      ctx.strokeStyle = shade(c, 0.55);
      ctx.stroke();
      ctx.save();
      ctx.clip();  // light crescent, clipped to the blob silhouette
      ctx.fillStyle = GUNK_LIGHT_FILL;
      ctx.beginPath();
      ctx.arc(x - r * 0.55, y - r * 0.55, r * 1.15, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = GUNK_SPEC_FILL;
      ctx.beginPath();
      ctx.ellipse(x - r * 0.32, y - r * 0.4, r * 0.17, r * 0.1, -0.6, 0, TAU);
      ctx.fill();

      // Eyes: sclera + pupils tracking the player; a periodic blink.
      const fx = this.lastPlayerDir.x, fy = this.lastPlayerDir.y;
      const px = -fy, py = fx;
      const eyeR = this.radius * GUNK_EYE_SIZE;
      const fwd = GUNK_EYE_FORWARD * this.radius, side = GUNK_EYE_SIDE * this.radius;
      const blinking = ((this.animT + this.wobblePhase) % GUNK_BLINK_PERIOD) < GUNK_BLINK_T;
      for (let s = -1; s <= 1; s += 2) {
        const ex = x + fx * fwd + px * side * s;
        const ey = y + fy * fwd + py * side * s;
        if (blinking) {
          ctx.strokeStyle = GUNK_EYE_COLOR;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(ex - eyeR, ey);
          ctx.lineTo(ex + eyeR, ey);
          ctx.stroke();
        } else {
          fillCircle(ctx, ex, ey, eyeR, GUNK_EYE_COLOR);
          fillCircle(ctx, ex + fx * eyeR * GUNK_PUPIL_SHIFT, ey + fy * eyeR * GUNK_PUPIL_SHIFT,
            eyeR * GUNK_PUPIL_SIZE, GUNK_PUPIL_COLOR);
        }
      }

      if (this.hitFlashT > 0) fillCircle(ctx, x, y, r, GUNK_FLASH_COLOR);
    }
  }

  /* ---- Bullet ---- */
  /** A single bullet, shared by the player and the gunks. */
  class Bullet {
    /** @param {object} b { x, y, vx, vy, r, dmg, color, fromPlayer, life } */
    constructor({ x, y, vx, vy, r, dmg, color, fromPlayer, life = BULLET_LIFE }) {
      this.x = x; this.y = y; this.vx = vx; this.vy = vy;
      this.r = r; this.dmg = dmg; this.color = color;
      this.fromPlayer = fromPlayer; this.life = life;
    }

    /**
     * Advances the bullet and ages it.
     * @param {number} dt seconds
     * @returns {boolean} false when life expired or it left the world
     *   (with a 20 px margin); true while it should stay alive.
     */
    update(dt) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.life -= dt;
      if (this.life <= 0) return false;
      const m = BULLET_WORLD_MARGIN;
      return this.x > -m && this.x < Engine.W + m && this.y > -m && this.y < Engine.H + m;
    }

    /** Draws a flat pellet with a short motion tail and a light core dot.
     * @param {CanvasRenderingContext2D} ctx */
    draw(ctx) {
      const vlen = Math.hypot(this.vx, this.vy) || 1;
      const nx = this.vx / vlen, ny = this.vy / vlen;
      const prevAlpha = ctx.globalAlpha;
      ctx.globalAlpha = prevAlpha * BULLET_TAIL_ALPHA;
      ctx.strokeStyle = this.color;
      ctx.lineWidth = this.r * 0.9;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(this.x - nx * BULLET_TAIL, this.y - ny * BULLET_TAIL);
      ctx.lineTo(this.x, this.y);
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.globalAlpha = prevAlpha;
      fillCircle(ctx, this.x, this.y, this.r, this.color);
      fillCircle(ctx, this.x - this.r * 0.25, this.y - this.r * 0.25,
        this.r * BULLET_CORE_R, BULLET_CORE_FILL);
    }
  }

  // Public API (SPEC §6.3).
  return { moveCircle, Player, Gunk, Bullet };
})();
