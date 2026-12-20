'use strict';
/*
Randomly Gunk — seeded RNG + random loadout generator (character, gun, ability,
map, gunk type). Pure functions: no DOM, no localStorage, no side effects.
Copyright (C) 2026 carpetblaster980
This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See the LICENSE file for details.
*/

/**
 * The single global of this file (docs/SPEC.md §6.2). All gameplay randomness
 * flows through the deterministic, seeded `Randomizer.Rng`; `Math.random()`
 * is used ONLY inside `makeSeed()` (STANDARD §8).
 */
const Randomizer = (() => {

  // --- Shared constants -------------------------------------------------

  /** Neon colors that read well on dark backgrounds (players, gunks, guns). */
  const NEON_COLORS = [
    '#00E5FF', '#2979FF', '#7C4DFF', '#FF4081', '#FF1744', '#FF6D00',
    '#FFC400', '#C6FF00', '#69F0AE', '#00E676', '#00B8D4', '#EEFF41',
  ];

  /** Body shapes shared by characters and gunks (SPEC §5). */
  const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'star'];

  /** Name syllables: 2-3 letter start + 2-6 letter end = 4-9 letter names. */
  const NAME_STARTS = [
    'Bli', 'Glo', 'Zap', 'Fiz', 'Mur', 'Squ', 'Vex', 'Dro', 'Plo', 'Gob',
    'Kra', 'Nib', 'Wug', 'Slo', 'Tof', 'Ras', 'Jib', 'Lor',
    'Bo', 'Ga', 'Ki', 'Mo', 'Fu', 'Za',
  ];
  const NAME_ENDS = [
    'gunk', 'bop', 'blat', 'zorp', 'mire', 'fizz', 'wort', 'lop', 'dank',
    'gulp', 'nug', 'puff', 'muck', 'dreg', 'spit', 'glop', 'ooze', 'wick',
    'tide', 'grub', 'belch', 'squirt', 'ox', 'ig',
  ];

  /** Player perks — NEVER health (Design.md: health is fixed 100 / 50 / 0). */
  const PERKS = [
    { id: 'speed', label: 'Sprinty', desc: '+15% move speed.' },
    { id: 'firerate', label: 'Trigger-Happy', desc: '+25% fire rate.' },
    { id: 'small', label: 'Pint-Size', desc: 'Smaller hitbox: radius 11 instead of 14.' },
    { id: 'agile', label: 'Slippery', desc: 'Ability cooldown -25%.' },
  ];

  /** One-shot abilities (SPEC §5 table). */
  const ABILITIES = [
    { id: 'dash', name: 'Gunk Dash', cooldown: 5, desc: 'Blink 160 px toward your move direction.' },
    { id: 'shield', name: 'Bubble Shield', cooldown: 12, desc: 'Fully invulnerable for 2.5 s.' },
    { id: 'slowmo', name: 'Gunk Time', cooldown: 14, desc: 'World slows to 45% speed for 3 s.' },
    { id: 'ghost', name: 'Ghost Gunk', cooldown: 10, desc: 'Pass through enemies and bullets for 2 s.' },
    { id: 'repel', name: 'Stink Burst', cooldown: 8, desc: 'Destroy enemy bullets within 180 px and knock enemies back 240 px.' },
  ];

  // --- Gun constants (SPEC §5 ranges) ------------------------------------

  const GUN_PREFIXES = [
    'Goo', 'Splatter', 'Sludge', 'Blob', 'Grime', 'Muck', 'Ooze', 'Slop',
    'Fizzle', 'Glop', 'Squirt', 'Spray', 'Gunk', 'Dribble',
  ];
  const GUN_SUFFIXES = [
    'Blaster', 'Cannon', 'Launcher', 'Zapper', 'Flinger', 'Squirter',
    'Popper', 'Sprayer', 'Thrower', 'Slinger', 'Blobber', '9000', 'Mk-II', 'Deluxe', 'Jr',
  ];
  const GUN_FIRE_RATE_MIN = 1.8, GUN_FIRE_RATE_MAX = 5.5, GUN_FIRE_RATE_PRECISION = 10; // shots/s
  const GUN_BULLET_SPEED_MIN = 340, GUN_BULLET_SPEED_MAX = 620;             // px/s
  const GUN_BULLET_SIZE_MIN = 3.5, GUN_BULLET_SIZE_MAX = 8, GUN_BULLET_SIZE_PRECISION = 10; // px
  const GUN_FAST_FIRE_RATE = 3;          // multi-shot only below this fire rate
  const GUN_MULTI_CHANCE = 0.35, GUN_MULTI_MIN_SHOTS = 2, GUN_MULTI_MAX_SHOTS = 3;
  const GUN_SINGLE_SHOT = 1, GUN_SINGLE_SPREAD_DEG = 0;
  const GUN_SPREAD_MIN_DEG = 4, GUN_SPREAD_MAX_DEG = 10, GUN_SPREAD_PRECISION = 10; // total spread
  const GUN_DAMAGE_MIN = 1, GUN_DAMAGE_MAX = 3;
  const GUN_DESC_FAST_BULLET = 540, GUN_DESC_SLOW_BULLET = 420; // flavor thresholds

  // --- Map constants ------------------------------------------------------

  const WORLD_W = 960, WORLD_H = 600;    // mirror Engine.W/H (SPEC §8), kept local for purity
  const MAP_MARGIN = 40;                 // rects stay inside this border
  const MAP_PATTERNS = ['grid', 'dots', 'checkers'];
  const OBSTACLE_MIN_COUNT = 4, OBSTACLE_MAX_COUNT = 9;
  const OBSTACLE_MIN_W = 60, OBSTACLE_MAX_W = 200, OBSTACLE_MIN_H = 40, OBSTACLE_MAX_H = 160;
  const OBSTACLE_GAP_PX = 24;            // reject rects touching an accepted rect inflated by this
  const OBSTACLE_RETRIES = 40;           // retries per rect
  const OBSTACLE_SET_RESTARTS = 8;       // full-set restarts before the fallback
  const CENTER_CLEAR_X = 480, CENTER_CLEAR_Y = 300, CENTER_CLEAR_RADIUS = 170;
  const FALLBACK_OBSTACLE_COUNT = 4;

  /** Dark bg + two low-contrast floor tones + bright wall + brighter edge. */
  const MAP_PALETTES = [
    { bg: '#0A0F16', floorA: '#111A24', floorB: '#15202C', wall: '#2F7FA6', wallEdge: '#7FD4F2' },
    { bg: '#0B130D', floorA: '#13221A', floorB: '#182A1F', wall: '#3AA45C', wallEdge: '#8CF0AC' },
    { bg: '#100B18', floorA: '#1B1329', floorB: '#221836', wall: '#8A5BD0', wallEdge: '#C9A6F7' },
    { bg: '#150F07', floorA: '#241A0A', floorB: '#2C200C', wall: '#D1912F', wallEdge: '#F7CC72' },
    { bg: '#150A0A', floorA: '#251111', floorB: '#2E1616', wall: '#CF4E3F', wallEdge: '#F78F80' },
    { bg: '#0D0D12', floorA: '#17171F', floorB: '#1D1D27', wall: '#8C93AC', wallEdge: '#D3DAF0' },
    { bg: '#081213', floorA: '#0F2022', floorB: '#13282B', wall: '#2FA3A0', wallEdge: '#84F0EC' },
    { bg: '#140810', floorA: '#23101C', floorB: '#2C1423', wall: '#D03A8C', wallEdge: '#F78AC6' },
  ];

  // --- Gunk constants (SPEC §5 ranges) ------------------------------------

  const GUNK_RADIUS_MIN = 12, GUNK_RADIUS_MAX = 20;               // px
  const GUNK_HP_MIN = 2, GUNK_HP_MAX = 5;
  const GUNK_SPEED_MIN = 55, GUNK_SPEED_MAX = 95;                 // px/s
  const GUNK_FIRE_RATE_MIN = 0.25, GUNK_FIRE_RATE_MAX = 0.7;      // shots/s
  const GUNK_FIRE_RATE_PRECISION = 20;                            // round to 0.05
  const GUNK_BULLET_SPEED_MIN = 150, GUNK_BULLET_SPEED_MAX = 260;  // px/s
  const GUNK_POINTS_MIN = 15, GUNK_POINTS_MAX = 40;
  const GUNK_KEEP_DIST_MIN = 110, GUNK_KEEP_DIST_MAX = 220;        // px from player
  const GUNK_PATTERNS = ['aimed', 'spread3', 'burst3', 'ring8'];

  // --- Seed constants -----------------------------------------------------

  const SEED_PREFIX = 'GK-', SEED_CODE_LENGTH = 6;
  /** Unambiguous alphabet: no 0/O, no 1/I. */
  const SEED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  // --- Deterministic PRNG (xmur3-style hash seeding mulberry32) -----------

  const MULBERRY32_STEP = 0x6D2B79F5, UINT32_SPAN = 4294967296;

  /** xmur3-style 32-bit string hash (public domain). @param {string} str @return {number} uint32 */
  function hashSeed(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  /**
   * Deterministic PRNG: hash(seed) feeds a mulberry32 stream. Same seed +
   * same call sequence always produces the same values.
   */
  class Rng {
    /** @param {string} seed - any string (e.g. 'GK-4F7Q2X'). */
    constructor(seed) {
      this._state = hashSeed(String(seed));
    }

    /** @return {number} next float in [0,1). */
    next() {
      this._state = (this._state + MULBERRY32_STEP) | 0;
      let t = Math.imul(this._state ^ (this._state >>> 15), 1 | this._state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / UINT32_SPAN;
    }

    /** @param {number} a @param {number} b @return {number} float in [a,b). */
    range(a, b) { return a + (b - a) * this.next(); }

    /** @param {number} a @param {number} b @return {number} integer in [a,b] inclusive. */
    int(a, b) { return a + Math.floor(this.next() * (b - a + 1)); }

    /** @param {Array} arr @return {*} a random element of `arr`. */
    pick(arr) { return arr[this.int(0, arr.length - 1)]; }

    /** @param {number} p @return {boolean} true with probability `p`. */
    chance(p) { return this.next() < p; }

    /** Fisher-Yates shuffle. @param {Array} arr @return {Array} new shuffled copy; input untouched. */
    shuffle(arr) {
      const copy = arr.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = this.int(0, i);
        const swap = copy[i];
        copy[i] = copy[j];
        copy[j] = swap;
      }
      return copy;
    }
  }

  // --- Small helpers ------------------------------------------------------

  /** @param {number} v @param {number} precision @return {number} v rounded to a multiple of 1/precision. */
  function roundTo(v, precision) {
    return Math.round(v * precision) / precision;
  }

  /** @param {number} v @param {number} lo @param {number} hi @return {number} v clamped into [lo,hi]. */
  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /** 2-part syllable name (4-9 letters), capitalized. @param {Rng} rng @return {string} */
  function randomName(rng) {
    const name = rng.pick(NAME_STARTS) + rng.pick(NAME_ENDS);
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  // --- Public rolls (SPEC §6.2) -------------------------------------------

  /**
   * Make a human-friendly seed like 'GK-4F7Q2X'. The ONLY place Math.random()
   * is allowed (STANDARD §8). @return {string}
   */
  function makeSeed() {
    let code = '';
    for (let i = 0; i < SEED_CODE_LENGTH; i++) {
      code += SEED_ALPHABET[Math.floor(Math.random() * SEED_ALPHABET.length)];
    }
    return SEED_PREFIX + code;
  }

  /**
   * Roll a character: syllable name, neon color, shape and ONE perk (never a
   * health perk - Design.md fixes health at 100 / 50 / 0). @param {Rng} rng
   * @return {{name:string,color:string,shape:string,perk:{id,label,desc}}}
   */
  function character(rng) {
    return {
      name: randomName(rng),
      color: rng.pick(NEON_COLORS),
      shape: rng.pick(SHAPES),
      perk: { ...rng.pick(PERKS) },
    };
  }

  /**
   * Roll a gun: name, color and stats. 2-3 bullet spreads only for fast
   * guns (fireRate < 3) and only with 35% probability. @param {Rng} rng
   * @return {Object} gun incl. a one-line `desc`
   */
  function gun(rng) {
    const name = rng.pick(GUN_PREFIXES) + ' ' + rng.pick(GUN_SUFFIXES);
    const color = rng.pick(NEON_COLORS);
    const fireRate = roundTo(rng.range(GUN_FIRE_RATE_MIN, GUN_FIRE_RATE_MAX), GUN_FIRE_RATE_PRECISION);
    const bulletSpeed = rng.int(GUN_BULLET_SPEED_MIN, GUN_BULLET_SPEED_MAX);
    const bulletSize = roundTo(rng.range(GUN_BULLET_SIZE_MIN, GUN_BULLET_SIZE_MAX), GUN_BULLET_SIZE_PRECISION);
    let bulletCount = GUN_SINGLE_SHOT;
    if (fireRate < GUN_FAST_FIRE_RATE && rng.chance(GUN_MULTI_CHANCE)) {
      bulletCount = rng.int(GUN_MULTI_MIN_SHOTS, GUN_MULTI_MAX_SHOTS);
    }
    const spread = bulletCount === GUN_SINGLE_SHOT
      ? GUN_SINGLE_SPREAD_DEG
      : roundTo(rng.range(GUN_SPREAD_MIN_DEG, GUN_SPREAD_MAX_DEG), GUN_SPREAD_PRECISION);
    const damage = rng.int(GUN_DAMAGE_MIN, GUN_DAMAGE_MAX);
    return {
      name, color, fireRate, bulletSpeed, bulletSize, bulletCount, spread, damage,
      desc: gunDesc(fireRate, bulletSpeed, bulletCount, spread, damage),
    };
  }

  /** One-line human summary of rolled gun stats. @return {string} */
  function gunDesc(fireRate, bulletSpeed, bulletCount, spread, damage) {
    const shots = bulletCount === GUN_SINGLE_SHOT
      ? 'a single round'
      : bulletCount + ' rounds in a ' + spread.toFixed(1) + '° spread';
    const speedWord = bulletSpeed >= GUN_DESC_FAST_BULLET ? 'very fast'
      : (bulletSpeed <= GUN_DESC_SLOW_BULLET ? 'slow but chunky' : 'quick');
    return 'Fires ' + shots + ', ' + fireRate.toFixed(1) + ' shots/s, '
      + damage + ' dmg per bullet, ' + speedWord + ' rounds.';
  }

  /** Roll one of the five abilities via rng.pick. @param {Rng} rng @return {Object} */
  function ability(rng) {
    return { ...rng.pick(ABILITIES) };
  }

  // -- map internals ---------------------------------------------------------

  /** True when `rect` touches or overlaps the central clear circle. */
  function touchesClearCircle(rect) {
    const cx = clamp(CENTER_CLEAR_X, rect.x, rect.x + rect.w);
    const cy = clamp(CENTER_CLEAR_Y, rect.y, rect.y + rect.h);
    const dx = CENTER_CLEAR_X - cx, dy = CENTER_CLEAR_Y - cy;
    return dx * dx + dy * dy <= CENTER_CLEAR_RADIUS * CENTER_CLEAR_RADIUS;
  }

  /** True when `rect` hits an already-accepted rect inflated by OBSTACLE_GAP_PX. */
  function rejectedByNeighbors(rect, accepted) {
    for (let i = 0; i < accepted.length; i++) {
      const other = accepted[i];
      const x = other.x - OBSTACLE_GAP_PX, y = other.y - OBSTACLE_GAP_PX;
      const w = other.w + OBSTACLE_GAP_PX * 2, h = other.h + OBSTACLE_GAP_PX * 2;
      if (rect.x < x + w && x < rect.x + rect.w
        && rect.y < y + h && y < rect.y + rect.h) {
        return true;
      }
    }
    return false;
  }

  /** Roll one candidate rect: size first, then a position inside the margins. */
  function rollObstacle(rng) {
    const w = rng.int(OBSTACLE_MIN_W, OBSTACLE_MAX_W);
    const h = rng.int(OBSTACLE_MIN_H, OBSTACLE_MAX_H);
    return {
      x: rng.int(MAP_MARGIN, WORLD_W - MAP_MARGIN - w),
      y: rng.int(MAP_MARGIN, WORLD_H - MAP_MARGIN - h),
      w, h,
    };
  }

  /**
   * Guaranteed-valid fallback: one rng-sized rect anchored in each corner
   * (TL/TR/BL/BR); they stay >= 70 px outside the clear circle and >= 200 px
   * apart by construction. @param {Rng} rng @return {Array<Object>}
   */
  function fallbackObstacles(rng) {
    const rects = [];
    for (let i = 0; i < FALLBACK_OBSTACLE_COUNT; i++) {
      const w = rng.int(OBSTACLE_MIN_W, OBSTACLE_MAX_W);
      const h = rng.int(OBSTACLE_MIN_H, OBSTACLE_MAX_H);
      rects.push({
        x: (i === 0 || i === 2) ? MAP_MARGIN : WORLD_W - MAP_MARGIN - w,
        y: (i < 2) ? MAP_MARGIN : WORLD_H - MAP_MARGIN - h,
        w, h,
      });
    }
    return rects;
  }

  /**
   * Rejection-sample `count` obstacle rects: up to OBSTACLE_RETRIES tries per
   * rect, restart the whole set up to OBSTACLE_SET_RESTARTS times when fewer
   * than OBSTACLE_MIN_COUNT were placed, then use the corner fallback.
   * @param {Rng} rng @param {number} count @return {Array<Object>} >= 4 rects
   */
  function rollObstacles(rng, count) {
    for (let attempt = 0; attempt < OBSTACLE_SET_RESTARTS; attempt++) {
      const accepted = [];
      for (let i = 0; i < count; i++) {
        for (let retry = 0; retry < OBSTACLE_RETRIES; retry++) {
          const rect = rollObstacle(rng);
          if (!touchesClearCircle(rect) && !rejectedByNeighbors(rect, accepted)) {
            accepted.push(rect);
            break;
          }
        }
      }
      if (accepted.length >= OBSTACLE_MIN_COUNT) return accepted;
    }
    return fallbackObstacles(rng);
  }

  /**
   * Roll a map: palette, floor pattern and 4-9 obstacle rects that never
   * overlap each other and never touch the central clear circle (SPEC §5).
   * @param {Rng} rng @return {{palette:Object,pattern:string,obstacles:Array<Object>}}
   */
  function map(rng) {
    const palette = { ...rng.pick(MAP_PALETTES) };
    const pattern = rng.pick(MAP_PATTERNS);
    const count = rng.int(OBSTACLE_MIN_COUNT, OBSTACLE_MAX_COUNT);
    return { palette, pattern, obstacles: rollObstacles(rng, count) };
  }

  /**
   * Roll a gunk type (SPEC §5). Enemy damage is NOT rolled here - enemy
   * bullets always deal 50 (Design.md). @param {Rng} rng @return {Object}
   */
  function enemyType(rng) {
    return {
      name: randomName(rng),
      color: rng.pick(NEON_COLORS),
      shape: rng.pick(SHAPES),
      radius: rng.int(GUNK_RADIUS_MIN, GUNK_RADIUS_MAX),
      hp: rng.int(GUNK_HP_MIN, GUNK_HP_MAX),
      speed: rng.int(GUNK_SPEED_MIN, GUNK_SPEED_MAX),
      fireRate: roundTo(rng.range(GUNK_FIRE_RATE_MIN, GUNK_FIRE_RATE_MAX), GUNK_FIRE_RATE_PRECISION),
      bulletSpeed: rng.int(GUNK_BULLET_SPEED_MIN, GUNK_BULLET_SPEED_MAX),
      points: rng.int(GUNK_POINTS_MIN, GUNK_POINTS_MAX),
      keepDist: rng.int(GUNK_KEEP_DIST_MIN, GUNK_KEEP_DIST_MAX),
      pattern: rng.pick(GUNK_PATTERNS),
    };
  }

  /**
   * Roll a full run: character, gun, ability, map - in that order. The
   * returned rng keeps its state for Game's wave rolls; run() consumes no
   * rng calls beyond the four rolls. @param {string} [seed] defaults to
   * makeSeed() when omitted. @return {{seed,rng,character,gun,ability,map}}
   */
  function run(seed) {
    const usedSeed = seed === undefined || seed === null ? makeSeed() : String(seed);
    const rng = new Rng(usedSeed);
    return {
      seed: usedSeed,
      rng,
      character: character(rng),
      gun: gun(rng),
      ability: ability(rng),
      map: map(rng),
    };
  }

  // Public API (SPEC §6.2)
  return { Rng, makeSeed, character, gun, ability, map, enemyType, run };
})();
