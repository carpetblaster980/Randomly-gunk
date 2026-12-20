'use strict';

/*
 * Randomly Gunk — map rendering: a run's map is rendered ONCE into an
 * offscreen 960x600 canvas (background, floor pattern, obstacle walls) and
 * blitted per frame, instead of repainting hundreds of cells every frame.
 * Copyright (C) 2026 carpetblaster980
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. See the LICENSE file for details.
 */

const World = (() => {
  /* ---- Tuning constants ---- */
  const FLOOR_CELL = 48;        // px between floor pattern cells
  const MENU_BG_ALPHA = 0.35;  // dimming for the preview map behind the menu
  const WALL_EDGE_INSET = 1;   // px inset of the obstacle edge stroke

  let mapCanvas = null;  // offscreen render of the current map
  let hasMap = false;    // false until the first build()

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
    ctx.lineWidth = 2;
    for (const o of map.obstacles) {
      ctx.fillStyle = pal.wall;
      ctx.fillRect(o.x, o.y, o.w, o.h);
      ctx.strokeStyle = pal.wallEdge;
      ctx.strokeRect(o.x + WALL_EDGE_INSET, o.y + WALL_EDGE_INSET,
        o.w - WALL_EDGE_INSET * 2, o.h - WALL_EDGE_INSET * 2);
    }
    hasMap = true;
  }

  /** Blit the cached map (cheap no-op before the first build()).
   *  @param {CanvasRenderingContext2D} ctx destination (world coords) */
  function draw(ctx) {
    if (hasMap) ctx.drawImage(mapCanvas, 0, 0);
  }

  /** Blit the cached map dimmed, behind the menu.
   *  @param {CanvasRenderingContext2D} ctx destination (world coords) */
  function drawMenu(ctx) {
    if (!hasMap) return;
    ctx.save();
    ctx.globalAlpha = MENU_BG_ALPHA;
    draw(ctx);
    ctx.restore();
  }

  /* ---- Public API ---- */
  return { build, draw, drawMenu };
})();
