'use strict';

/*
 * Randomly Gunk — input interpretation: keyboard/joystick movement intent,
 * mouse/auto aim, fire intent, touch control-mode tracking (hybrid laptops
 * keep mouse aim) and the on-touch joystick indicator.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */

const Controls = (() => {
  /* ---- Tuning constants ---- */
  const JOYSTICK_RADIUS = 60;   // px of drag for full speed
  const JOYSTICK_DEADZONE = 8;  // px of deadzone before moving
  const JOYSTICK_DOT_R = 10;    // indicator dot radius, px
  const TAU = Math.PI * 2;

  /* ---- State ---- */
  let controlMode = 'mouse';  // 'mouse' | 'touch', follows the last pointer type
  let touchActive = false;    // virtual joystick engaged
  const touchOrigin = { x: 0, y: 0 };

  /** True when the latest pointer interaction was a touch (hybrid laptops
   *  with both a mouse and a touchscreen keep working in either mode). */
  function isTouchMode() {
    return controlMode === 'touch';
  }

  /** Drop stale joystick state (run start, resume from pause). */
  function resetTouch() {
    touchActive = false;
  }

  /** Fill `out` {x, y} with a -1..1 move intent: touch joystick first,
   *  then WASD/arrows. Joystick drags are analog (capped at full speed).
   *  @param {{x: number, y: number}} out move vector to fill in place */
  function readMove(out) {
    if (touchActive) {
      const px = Engine.input.pointer.x - touchOrigin.x;
      const py = Engine.input.pointer.y - touchOrigin.y;
      const len = Math.hypot(px, py);
      if (len < JOYSTICK_DEADZONE) {
        out.x = 0;
        out.y = 0;
        return;
      }
      const k = Math.min(1, len / JOYSTICK_RADIUS) / len;
      out.x = px * k;
      out.y = py * k;
      return;
    }
    const keys = Engine.input.keys;
    const left = keys.has('KeyA') || keys.has('ArrowLeft');
    const right = keys.has('KeyD') || keys.has('ArrowRight');
    const up = keys.has('KeyW') || keys.has('ArrowUp');
    const down = keys.has('KeyS') || keys.has('ArrowDown');
    out.x = (right ? 1 : 0) - (left ? 1 : 0);
    out.y = (down ? 1 : 0) - (up ? 1 : 0);
  }

  /** Fill `out` {x, y} with the aim vector, player-relative: cursor minus
   *  player in mouse mode, nearest gunk direction in touch mode.
   *  @param {{x: number, y: number}} out aim vector to fill in place
   *  @param {{x: number, y: number}} playerPos player center
   *  @param {Array<{pos: {x: number, y: number}}>} gunks live enemies */
  function readAim(out, playerPos, gunks) {
    if (!isTouchMode()) {
      out.x = Engine.input.pointer.x - playerPos.x;
      out.y = Engine.input.pointer.y - playerPos.y;
      return;
    }
    let nearest = null;
    let bestD2 = Infinity;
    for (const g of gunks) {
      const d2 = Engine.utils.dist2(playerPos.x, playerPos.y, g.pos.x, g.pos.y);
      if (d2 < bestD2) {
        bestD2 = d2;
        nearest = g;
      }
    }
    if (nearest) {
      out.x = nearest.pos.x - playerPos.x;
      out.y = nearest.pos.y - playerPos.y;
    } else {
      out.x = 0;  // keeps the player's previous aim
      out.y = 0;
    }
  }

  /** True while the player should be firing (auto-fire in touch mode).
   *  @return {boolean} */
  function readFiring() {
    if (isTouchMode()) return true;
    return Engine.input.pointer.down || Engine.input.keys.has('Space');
  }

  /** Draw the on-touch joystick indicator: origin ring + position dot.
   *  @param {CanvasRenderingContext2D} ctx destination (world coords) */
  function drawJoystick(ctx) {
    if (!touchActive) return;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(touchOrigin.x, touchOrigin.y, JOYSTICK_RADIUS, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.beginPath();
    ctx.arc(Engine.input.pointer.x, Engine.input.pointer.y, JOYSTICK_DOT_R, 0, TAU);
    ctx.fill();
  }

  /** Attach every input listener. Call once from Game.bindEvents.
   *  @param {HTMLCanvasElement} canvas the game canvas */
  function bind(canvas) {
    // Virtual joystick: only touch pointers; positions come from Engine.input.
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

    // Control mode follows the latest pointer type: a mouse on a touch
    // laptop restores mouse aiming; a finger switches to joystick mode.
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType) controlMode = e.pointerType === 'touch' ? 'touch' : 'mouse';
    });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') controlMode = 'mouse';
    });
  }

  /* ---- Public API ---- */
  return { isTouchMode, readMove, readAim, readFiring, resetTouch, drawJoystick, bind };
})();
