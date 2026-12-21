'use strict';

/*
 * Randomly Gunk — Core engine: letterboxed canvas view, frame loop, input, events
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */

/**
 * Engine owns everything gameplay-agnostic: the fixed 960x600 logical world
 * view (device-pixel-ratio aware letterboxing onto the viewport canvas), a
 * capped-delta requestAnimationFrame loop, normalized keyboard/pointer/touch
 * input in world coordinates, the coarse game state, a small event bus and
 * shared math helpers. Its only outbound call is window.Game.frame(dt, ctx)
 * from inside the loop. All private state lives in this closure, so the file
 * adds exactly one top-level global: Engine.
 */
const Engine = (() => {
  // ---- Constants (docs/SPEC.md §6.1 and §8) --------------------------------
  const WORLD_W = 960;               // logical world width, px
  const WORLD_H = 600;               // logical world height, px
  const MAX_DT_SECONDS = 0.05;       // frame delta cap (tab-switch spikes)
  const MIN_DT_SECONDS = 0;          // floor guarding against clock jumps
  const MS_PER_SECOND = 1000;
  const BG_COLOR = '#07090c';        // ink-900 ramp tone (docs/ART.md), matches body
  const DEFAULT_DPR = 1;            // fallback device pixel ratio
  const MIN_BACKING_PX = 1;          // smallest canvas backing-store size
  const PRIMARY_BUTTON = 0;          // left mouse / touch / pen contact
  const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
  const VALID_STATES = new Set(['menu', 'playing', 'paused', 'gameover']);
  // Page defaults (scrolling) for these keys are blocked while playing only.
  const BLOCKED_KEYS = new Set([
    'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space',
  ]);

  // ---- Private state (closure-scoped, never global) ------------------------
  let canvas = null;         // #game-canvas element
  let ctx = null;            // its 2d rendering context
  let dpr = DEFAULT_DPR;     // current device pixel ratio
  let scale = 1;             // world px -> css px
  let offsetX = 0;           // letterbox offset, css px
  let offsetY = 0;
  let rafId = null;          // pending requestAnimationFrame handle
  let lastTime = 0;          // ms timestamp of the previous frame
  let initialized = false;   // init() completed successfully
  let firstInteractionDone = false;  // 'first-interaction' emitted once
  const listeners = new Map();      // event name -> array of callbacks

  // ---- Shared math (exposed through Engine.utils) --------------------------
  /** Clamp v into the inclusive range [a, b]. */
  function clamp(v, a, b) {
    return Math.min(Math.max(v, a), b);
  }

  /** Squared euclidean distance between (x1, y1) and (x2, y2). */
  function dist2(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    return dx * dx + dy * dy;
  }

  // ---- View sizing ---------------------------------------------------------
  /** Resize the backing store and recompute scale + letterbox offsets. */
  function computeSizing() {
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return; // hidden canvas: keep the last view
    dpr = window.devicePixelRatio || DEFAULT_DPR;
    canvas.width = Math.max(MIN_BACKING_PX, Math.round(cssW * dpr));
    canvas.height = Math.max(MIN_BACKING_PX, Math.round(cssH * dpr));
    scale = Math.min(cssW / WORLD_W, cssH / WORLD_H);
    offsetX = (cssW - WORLD_W * scale) / 2;
    offsetY = (cssH - WORLD_H * scale) / 2;
  }

  /** Window resize: recompute the view, then emit 'resize'. */
  function onWindowResize() {
    computeSizing();
    api.emit('resize');
  }

  // ---- Input handlers -----------------------------------------------------
  /** keydown: block page scroll while playing, track the key, emit events. */
  function onKeyDown(e) {
    if (api.state === 'playing' && BLOCKED_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return; // OS auto-repeat carries no new information
    api.input.keys.add(e.code);
    if (!firstInteractionDone) {
      firstInteractionDone = true;
      api.emit('first-interaction');
    }
    api.emit('key:down', { code: e.code });
  }

  /** keyup: forget the released key. */
  function onKeyUp(e) {
    api.input.keys.delete(e.code);
  }

  /** Map a pointer event's viewport coords to world coords. */
  function pointerWorld(e) {
    const rect = canvas.getBoundingClientRect();
    return api.toWorld(e.clientX - rect.left, e.clientY - rect.top);
  }

  /** pointerdown (primary button only): update state, capture, emit. */
  function onPointerDown(e) {
    if (e.button !== PRIMARY_BUTTON) return;
    const world = pointerWorld(e);
    api.input.pointer.x = world.x;
    api.input.pointer.y = world.y;
    api.input.pointer.down = true;
    try {
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    } catch (err) {
      // Pointer capture is best effort; input works without it.
    }
    if (!firstInteractionDone) {
      firstInteractionDone = true;
      api.emit('first-interaction');
    }
    api.emit('pointer:down', world);
  }

  /** pointermove: track the pointer in world coords, emit 'pointer:move'. */
  function onPointerMove(e) {
    const world = pointerWorld(e);
    api.input.pointer.x = world.x;
    api.input.pointer.y = world.y;
    api.emit('pointer:move', world);
  }

  /** pointerup/pointercancel (primary button): release, emit 'pointer:up'. */
  function onPointerUp(e) {
    if (e.type === 'pointerup' && e.button !== PRIMARY_BUTTON) return;
    const world = pointerWorld(e);
    api.input.pointer.x = world.x;
    api.input.pointer.y = world.y;
    api.input.pointer.down = false;
    api.emit('pointer:up', world);
  }

  /** Tab hidden while playing -> auto-pause. */
  function onVisibilityChange() {
    if (document.hidden && api.state === 'playing') api.setState('paused');
  }

  /** Window blur: clear held keys/pointer (stuck-input guard) and auto-pause. */
  function onBlur() {
    api.input.keys.clear();
    api.input.pointer.down = false;
    if (api.state === 'playing') api.setState('paused');
  }

  // ---- Frame loop ---------------------------------------------------------
  /** One frame: capped dt, dark background fill, letterbox transform, hand off. */
  function frame(now) {
    rafId = window.requestAnimationFrame(frame); // schedule first so stop() works mid-frame
    const elapsed = (now - lastTime) / MS_PER_SECOND;
    const dt = clamp(elapsed, MIN_DT_SECONDS, MAX_DT_SECONDS) * api.timeScale;
    lastTime = now;
    // Clear in device space: reset the transform first, otherwise the
    // previous frame's world transform shrinks the cleared rectangle
    // (visible as trails when scale x dpr < 1, e.g. small windows).
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offsetX * dpr, offsetY * dpr);
    // `const Game` in a classic script is a global lexical binding, not a
    // window property — probe the identifier itself, never window.Game.
    if (typeof Game !== 'undefined' && typeof Game.frame === 'function') {
      Game.frame(dt, ctx);
    }
  }

  // ---- Public API (docs/SPEC.md §6.1) --------------------------------------
  const api = {
    /** Fixed logical world width in px. */
    W: WORLD_W,
    /** Fixed logical world height in px. */
    H: WORLD_H,
    /** Coarse game state: 'menu' | 'playing' | 'paused' | 'gameover'. */
    state: 'menu',
    /** Global time scale; slowmo sets 0.45, Engine only applies it to dt. */
    timeScale: 1,
    /** True when the user prefers reduced motion. */
    reducedMotion: window.matchMedia(REDUCED_MOTION_QUERY).matches,
    /** Normalized input: held e.code values, last pointer in world coords. */
    input: {
      keys: new Set(),
      pointer: { x: 0, y: 0, down: false },
      hasTouch: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
    },

    /**
     * Find #game-canvas, take its 2d context, compute the initial sizing
     * and attach every listener (window resize/keydown/keyup/blur, canvas
     * pointer events, document visibilitychange). Idempotent. No loop yet.
     * @returns {void}
     */
    init() {
      if (initialized) return;
      canvas = document.getElementById('game-canvas');
      if (canvas === null) {
        throw new Error('Engine.init: #game-canvas not found');
      }
      ctx = canvas.getContext('2d');
      if (ctx === null) {
        throw new Error('Engine.init: canvas 2d context unavailable');
      }
      computeSizing();
      window.addEventListener('resize', onWindowResize);
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp); // same release path
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('blur', onBlur);
      initialized = true;
    },

    /**
     * Start the requestAnimationFrame loop (runs init() first if needed;
     * safe to call repeatedly). Per frame: dt = min(elapsed, 0.05) x
     * timeScale seconds, fill the whole canvas with the dark background,
     * apply the letterbox transform scaled by the device pixel ratio, then
     * call window.Game.frame(dt, ctx) when Game exists.
     * @returns {void}
     */
    start() {
      if (!initialized) api.init();
      if (rafId !== null) return; // already running
      lastTime = window.performance.now();
      rafId = window.requestAnimationFrame(frame);
    },

    /**
     * Cancel the animation loop. Safe when not running.
     * @returns {void}
     */
    stop() {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    },

    /**
     * Transition to another state; no-op when unchanged or invalid.
     * Emits 'state:menu' | 'state:playing' | 'state:paused' |
     * 'state:gameover' on every real transition.
     * @param {string} s - Target state name.
     * @returns {void}
     */
    setState(s) {
      if (!VALID_STATES.has(s) || api.state === s) return;
      api.state = s;
      api.emit('state:' + s);
    },

    /**
     * Flip between 'playing' and 'paused'; no-op in the other states.
     * @returns {void}
     */
    togglePause() {
      if (api.state === 'playing') {
        api.setState('paused');
      } else if (api.state === 'paused') {
        api.setState('playing');
      }
    },

    /**
     * Subscribe to an Engine event ('state:*', 'key:down', 'pointer:down',
     * 'pointer:move', 'pointer:up', 'resize', 'first-interaction', ...).
     * @param {string} event - Event name.
     * @param {Function} cb - Handler invoked with the event payload.
     * @returns {Function} Unsubscribe function (idempotent).
     */
    on(event, cb) {
      let cbs = listeners.get(event);
      if (cbs === undefined) {
        cbs = [];
        listeners.set(event, cbs);
      }
      cbs.push(cb);
      return function unsubscribe() {
        const list = listeners.get(event);
        if (list === undefined) return;
        const i = list.indexOf(cb);
        if (i !== -1) list.splice(i, 1);
      };
    },

    /**
     * Call every subscriber of an event, in subscription order.
     * @param {string} event - Event name.
     * @param {*} [data] - Optional payload handed to each subscriber.
     * @returns {void}
     */
    emit(event, data) {
      const cbs = listeners.get(event);
      if (cbs === undefined) return;
      for (const cb of cbs.slice()) {
        cb(data);
      }
    },

    /**
     * Convert canvas-local screen coordinates (css px) into world coords.
     * @param {number} sx - Horizontal screen coordinate.
     * @param {number} sy - Vertical screen coordinate.
     * @returns {{x: number, y: number}} The same point in world coordinates.
     */
    toWorld(sx, sy) {
      return { x: (sx - offsetX) / scale, y: (sy - offsetY) / scale };
    },

    /** Shared, pure math helpers. */
    utils: {
      /** Clamp v into the inclusive range [a, b]. */
      clamp,
      /** Linear interpolation: a + (b - a) * t. */
      lerp(a, b, t) { return a + (b - a) * t; },
      /** Euclidean distance between (x1, y1) and (x2, y2). */
      dist(x1, y1, x2, y2) { return Math.sqrt(dist2(x1, y1, x2, y2)); },
      /** Squared euclidean distance between (x1, y1) and (x2, y2). */
      dist2,
      /** Angle in radians from point (x1, y1) toward point (x2, y2). */
      angleTo(x1, y1, x2, y2) { return Math.atan2(y2 - y1, x2 - x1); },
      /** True when circles (x1, y1, r1) and (x2, y2, r2) touch or overlap. */
      circleCircle(x1, y1, r1, x2, y2, r2) {
        const reach = r1 + r2;
        return dist2(x1, y1, x2, y2) <= reach * reach;
      },
      /** True when circle (cx, cy, r) touches or overlaps rect {x, y, w, h}. */
      circleRect(cx, cy, r, rect) {
        const nearX = clamp(cx, rect.x, rect.x + rect.w);
        const nearY = clamp(cy, rect.y, rect.y + rect.h);
        return dist2(cx, cy, nearX, nearY) <= r * r;
      },
      /** Move cur toward target by at most step; never overshoots. */
      approach(cur, target, step) {
        return cur < target
          ? Math.min(cur + step, target)
          : Math.max(cur - step, target);
      },
    },
  };

  return api;
})();
