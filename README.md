# Randomly Gunk

A completely random top-down arena shooter, in one page of vanilla HTML, CSS
and JavaScript. Every run rolls a new **character**, **gun**, **ability** and
**map** from a seeded random generator — then waves of random gunk creatures
come to splatter you.

> Design (from `Design.md`): *a shooting game where the weapons and the maps
> are completely random, with random characters, random guns including random
> abilities, and a health bar that starts at 100 — if you get shot, your health
> is 50, and when you get shot two times you die.*

![Menu with a rolled run](assets/menu.png)

![Gameplay](assets/gameplay.png)

## Play

No install, no build step:

1. Download or clone this repository.
2. Open `index.html` in any modern browser (or host it on GitHub Pages).

| | Controls |
|---|---|
| Move | <kbd>WASD</kbd> / <kbd>arrows</kbd> |
| Aim / fire | mouse + hold left button, or hold <kbd>Space</kbd> |
| Ability | <kbd>E</kbd> or the square HUD chip |
| Pause | <kbd>P</kbd> / <kbd>Esc</kbd> (auto-pauses when the tab loses focus) |
| Touch | drag anywhere to move — aim and fire are automatic |

You have **100 HP; every hit costs exactly 50.** Two hits and you are gunk.
Survive waves, pop gunks, chase your best score (saved in your browser).

## Every run is random

Each run rolls, from a seed shown in the menu and on the game-over screen:

- **Character** — name, neon color, body shape and one perk (speed, fire rate,
  small hitbox or faster ability cooldown). Never a health perk: the
  100 → 50 → 0 rule is untouchable.
- **Gun** — name, fire rate, bullet speed and size, single/dual/triple shot,
  spread and per-bullet damage.
- **Ability** — one of Gunk Dash (blink), Bubble Shield (invulnerable),
  Gunk Time (slow motion), Ghost Gunk (phase through everything) or
  Stink Burst (clear bullets + knockback).
- **Map** — palette, floor pattern and 4–9 obstacle walls, always leaving the
  center clear.
- **Gunks** — each wave rolls enemy types: shape, speed, hit points, firing
  pattern (`aimed`, `spread3`, `burst3`, `ring8`) and points.

The same seed always produces the same run — the menu shows the seed of your
next roll. Reroll in the menu if you dislike it.

## Project layout

```
index.html          DOM shell: canvas, HUD, overlays
css/style.css       lab-chrome theme: ink + one acid accent, mono type
js/engine.js        loop, states, letterboxed canvas view, input, events
js/randomizer.js    seeded RNG + all random content generators
js/entities.js      player, gunks, bullets, sliding movement
js/effects.js       particles, rings, splats, floating text, shake, sfx
js/world.js         map rendering (extruded walls, vignette), cached per run
js/controls.js      input: keyboard, mouse, joystick, aim mode
js/game.js          orchestrator: waves, collisions, HUD, overlays
docs/SPEC.md        module contract everything is built against
docs/STANDARD.md    engineering standard every change must follow
docs/ART.md         art direction every visual change must follow
```

No frameworks, no libraries, no network requests — just open `index.html`.

## Development

- Definition of done lives in `docs/STANDARD.md`: `node --check` on every JS
  file, zero console errors through a full
  menu → play → pause → game over → restart cycle, and reviewer sign-off
  against the standard.
- Keep tuning values in one place: the constants at the top of each module
  mirror `docs/SPEC.md` §8.
- The game was built by a five-coder/five-reviewer agent pipeline following
  the spec and standard above, then given one cohesive art pass
  (`docs/ART.md`): gooey blob enemies with drips and tracking eyes, a visor
  ship with a thruster flame, extruded walls with a containment frame, splat
  decals where gunks die, and a lab-instrument UI that stays out of the way of
  the random candy-colored content.

## License

GPL-3.0 — see [LICENSE](LICENSE).
