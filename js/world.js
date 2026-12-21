'use strict';

/*
 * Randomly Gunk — map rendering: a run's map is rendered ONCE into an
 * offscreen 960x600 canvas and blitted per frame. Style per docs/ART.md:
 * extruded wall blocks, a containment frame, corner brackets and an edge
 * vignette; drifting ambience blobs behind the menu.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */

const World = (() => {
  /* ---- Tuning constants (ART.md) ---- */
  const FLOOR_CELL = 48;         // px between floor pattern cells
  const MENU_BG_ALPHA = 0.35;    // dimming for the preview map behind the menu
  const WALL_EDGE_INSET = 1;     // px inset of the obstacle edge stroke
  const WALL_LIP_DX = 4;         // px extrusion offsets: darker side lip
  const WALL_LIP_DY = 5;
  const WALL_LIP_SHADE = 0.55;   // side lip darkening factor
  const WALL_OUTLINE_SHADE = 0.8;
  const FRAME_INSET = 3;         // px: containment frame line inset
  const FRAME_ALPHA = 0.3;
  const BRACKET_LEN = 26;        // px: corner bracket arm length
  const BRACKET_ALPHA = 0.55;
  const VIGNETTE_INNER = 0.42;   // fraction of world height, transparent core
  const VIGNETTE_OUTER = 0.78;   // fraction of world diagonal, dark edge
  const VIGNETTE_ALPHA = 0.4;
  // Menu ambience: slow drifting flat blobs (x, y are fractions of the world).
  const MENU_BLOBS = [
    { fx: 0.18, fy: 0.24, r: 60, spd: 0.11, ph: 0.0, amp: 46, color: 'rgba(200, 245, 66, 0.05)' },
    { fx: 0.82, fy: 0.30, r: 46, spd: 0.09, ph: 2.1, amp: 38, color: 'rgba(255, 255, 255, 0.030)' },
    { fx: 0.30, fy: 0.78, r: 52, spd: 0.08, ph: 4.0, amp: 42, color: 'rgba(255, 255, 255, 0.025)' },
    { fx: 0.74, fy: 0.82, r: 66, spd: 0.12, ph: 1.2, amp: 50, color: 'rgba(200, 245, 66, 0.04)' },
    { fx: 0.52, fy: 0.16, r: 34, spd: 0.14, ph: 5.3, amp: 30, color: 'rgba(255, 255, 255, 0.028)' },
  ];

  let mapCanvas = null;  // offscreen render of the current map
  let hasMap = false;   // false until the first build()

  /** Multiply a #rrggbb color by k (<1 darkens). Passes unknown colors through.
   *  @param {string} hex #rrggbb color @param {number} k multiplier */
  function shade(hex, k) {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
    const n = parseInt(hex.slice(1), 16);
    const r = Math.min(255, Math.round(((n >> 16) & 255) * k));
    const g = Math.min(255, Math.round(((n >> 8) & 255) * k));
    const b = Math.min(255, Math.round((n & 255) * k));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  /** Paint one of three floor patterns in low-contrast palette tones.
   *  @param {CanvasRenderingContext2D} ctx destination (world coords)
   *  @param {{floorA: string, floorB: string}} pal map palette tones
   *  @param {string} pattern 'grid' | 'dots' | 'checkers' */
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

  /** Extruded wall block: darker side lip offset down-right under the top
   *  face, bright edge stroke, thin dark outline (ART.md §4).
   *  @param {CanvasRenderingContext2D} ctx destination (world coords)
   *  @param {{x: number, y: number, w: number, h: number}} o obstacle rect
   *  @param {{wall: string, wallEdge: string}} pal map palette */
  function drawWall(ctx, o, pal) {
    ctx.fillStyle = shade(pal.wall, WALL_LIP_SHADE);
    ctx.fillRect(o.x + WALL_LIP_DX, o.y + WALL_LIP_DY, o.w, o.h);
    ctx.fillStyle = pal.wall;
    ctx.fillRect(o.x, o.y, o.w, o.h);
    ctx.lineWidth = 1;
    ctx.strokeStyle = shade(pal.wall, WALL_OUTLINE_SHADE);
    ctx.strokeRect(o.x + 0.5, o.y + 0.5, o.w - 1, o.h - 1);
    ctx.lineWidth = 2;
    ctx.strokeStyle = pal.wallEdge;
    ctx.strokeRect(o.x + WALL_EDGE_INSET, o.y + WALL_EDGE_INSET,
      o.w - WALL_EDGE_INSET * 2, o.h - WALL_EDGE_INSET * 2);
  }

  /** Containment frame: inset line + corner brackets, in the edge color.
   *  @param {CanvasRenderingContext2D} ctx destination (world coords)
   *  @param {string} edge palette wallEdge color */
  function drawFrame(ctx, edge) {
    const w = Engine.W, h = Engine.H, i = FRAME_INSET;
    ctx.save();
    ctx.globalAlpha = FRAME_ALPHA;
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.strokeRect(i + 0.5, i + 0.5, w - i * 2 - 1, h - i * 2 - 1);
    ctx.globalAlpha = BRACKET_ALPHA;
    ctx.lineWidth = 2;
    ctx.beginPath();
    // top-left bracket
    ctx.moveTo(i, i + BRACKET_LEN); ctx.lineTo(i, i); ctx.lineTo(i + BRACKET_LEN, i);
    // top-right
    ctx.moveTo(w - i - BRACKET_LEN, i); ctx.lineTo(w - i, i); ctx.lineTo(w - i, i + BRACKET_LEN);
    // bottom-right
    ctx.moveTo(w - i, h - i - BRACKET_LEN); ctx.lineTo(w - i, h - i); ctx.lineTo(w - i - BRACKET_LEN, h - i);
    // bottom-left
    ctx.moveTo(i + BRACKET_LEN, h - i); ctx.lineTo(i, h - i); ctx.lineTo(i, h - i - BRACKET_LEN);
    ctx.stroke();
    ctx.restore();
  }

  /** Edge vignette: radial dark falloff toward the world border (the only
   *  gradient allowed besides the damage vignette — ART.md §3).
   *  @param {CanvasRenderingContext2D} ctx destination (world coords) */
  function drawVignette(ctx) {
    const grad = ctx.createRadialGradient(
      Engine.W / 2, Engine.H / 2, Engine.H * VIGNETTE_INNER,
      Engine.W / 2, Engine.H / 2, Math.hypot(Engine.W, Engine.H) / 2 * (VIGNETTE_OUTER * 2));
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,' + VIGNETTE_ALPHA + ')');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, Engine.W, Engine.H);
  }

  /** Render `map` once into the offscreen canvas (call on every run start /
   *  preview reroll; the content never changes within a run).
   *  @param {{palette: Object, pattern: string, obstacles: Array}} map */
  function build(map) {
    if (!mapCanvas) {
      mapCanvas = document.createElement('canvas');
      mapCanvas.width = Engine.W;
      mapCanvas.height = Engine.H;
    }
    const ctx = mapCanvas.getContext('2d');
    const pal = map.palette;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, Engine.W, Engine.H);
    drawFloor(ctx, pal, map.pattern);
    for (const o of map.obstacles) drawWall(ctx, o, pal);
    drawFrame(ctx, pal.wallEdge);
    drawVignette(ctx);
    hasMap = true;
  }

  /** Blit the cached map (cheap no-op before the first build()).
   *  @param {CanvasRenderingContext2D} ctx destination (world coords) */
  function draw(ctx) {
    if (hasMap) ctx.drawImage(mapCanvas, 0, 0);
  }

  /** Blit the cached map dimmed behind the menu, plus slow drifting ambience
   *  blobs (flat circles, ART.md §3).
   *  @param {CanvasRenderingContext2D} ctx destination (world coords)
   *  @param {number} t seconds since the menu opened */
  function drawMenu(ctx, t) {
    if (!hasMap) return;
    ctx.save();
    ctx.globalAlpha = MENU_BG_ALPHA;
    draw(ctx);
    ctx.restore();
    const drift = Engine.reducedMotion ? 0 : t;
    for (const b of MENU_BLOBS) {
      const x = b.fx * Engine.W + Math.sin(drift * b.spd + b.ph) * b.amp;
      const y = b.fy * Engine.H + Math.cos(drift * b.spd * 0.8 + b.ph) * b.amp * 0.7;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(x, y, b.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ---- Public API (SPEC §6.6) ---- */
  return { build, draw, drawMenu };
})();
