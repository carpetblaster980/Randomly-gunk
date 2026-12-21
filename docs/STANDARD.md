# Randomly Gunk — Engineering Standard (STANDARD)

Every contribution to this repository MUST follow this standard. Reviewers
reject code that violates it.

## 1. Language & compatibility
- Vanilla ES2020 JavaScript, HTML5, CSS. **No frameworks, no libraries, no
  build step, no network requests.** The game runs by opening `index.html`.
- Must work in evergreen Chrome/Edge/Firefox/Safari, desktop and mobile.

## 2. Structure
- One global object per file (see `docs/SPEC.md` §2 for load order).
- Files stay under ~400 lines; functions under ~45 lines and do one thing.
  Exception: the orchestrator `js/game.js` owns all the wiring and may reach
  ~600 lines — extract a pure subsystem into its own module instead of growing
  it past that.
- No file knows another file's internals — only the public APIs in SPEC.md.

## 3. Naming
- `camelCase` for variables/functions, `PascalCase` for classes and module
  globals, `SCREAMING_SNAKE_CASE` for constants.
- No magic numbers: tuning values live in SPEC.md §8 and are defined as named
  constants (or read from the run/shape data) — never inline `0.06` in logic.

## 4. Documentation
- Every source file starts with a header comment: one-line purpose + the
  GPL-3.0 notice (see §10).
- Every public function/method gets a short JSDoc-style comment
  (params, return value, side effects).

## 5. Correctness
- `'use strict';` at the top of every JS file.
- `const` by default, `let` when reassigned, **never `var`**.
- Strict equality `===` only. No `eval`, no `new Function`, no `with`.
- External data is guarded: localStorage access is wrapped in try/catch
  (private mode must not crash the game); JSON/number parsing is validated.
- No unbounded growth: arrays that grow every frame must be culled.

## 6. Performance
- Game logic runs only inside the requestAnimationFrame loop with a capped
  delta-time; no `setInterval` for gameplay.
- No object/array allocation inside per-frame hot loops when avoidable
  (reuse arrays; spawn particles from a pool).
- DOM/HUD writes only when a value changes (cache element references and the
  last written value), never per frame unconditionally.

## 7. UX & accessibility
- Fully keyboard playable; all interactive elements are real `<button>`s with
  visible `:focus-visible` styling and `aria-label`s for icon-only buttons.
- Pause on window blur; `prefers-reduced-motion` disables screen shake and
  decorative animation.
- Responsive: works at 375 px wide (portrait phone) up to desktop; HUD text
  uses relative/clamped sizes; nothing overlaps or clips at small sizes.
- Information is never conveyed by color alone (health bar has numbers).
- All visual changes follow `docs/ART.md` — the art direction: ink chrome with
  a single accent, mono typography, flat layered shading, no glow.

## 8. Randomness (project-specific)
- ALL gameplay randomness flows through `Randomizer.Rng` seeded per run.
  `Math.random()` is allowed ONLY inside `Randomizer.makeSeed()` and purely
  cosmetic, non-gameplay effects (menu sparkles).
- Runs are reproducible: same seed → same character, gun, ability, map and
  wave rolls. The seed is displayed in the UI.
- **Design rule (inviolable):** the player's health starts at 100, every hit
  deals exactly 50, the player dies at 0. No perk, wave, or item may alter it.

## 9. Repo hygiene
- No secrets, tokens, credentials or personal data ever get committed.
- `.gitignore` covers OS junk and local env files.
- No `TODO`/`FIXME`/placeholder text in shipped code.
- History: small, honest commits with imperative messages
  ("Add wave scaling", not "stuff").

## 10. License
- The project is GPL-3.0 (see `LICENSE`). Every source file carries the short
  header:

```
Randomly Gunk — <one-line file purpose>
Copyright (C) 2026 carpetblaster980
This program is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See the LICENSE file for details.
```

## 11. Definition of done
A change is done when: `node --check` passes for every JS file, the game loads
with zero console errors, the full cycle (menu → play → pause → game over →
restart) works, and a reviewer has checked it against this standard.
