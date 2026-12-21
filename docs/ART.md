# Randomly Gunk — Art Direction (ART)

The look is a **specimen lab**: the arena is a containment chamber, the gunks are
specimens, and the UI reads like lab equipment. These rules exist so the game
looks *designed*, not decorated. Every visual change must follow them; when in
doubt, remove decoration rather than add it.

## 1. Typography

- One voice: monospace everywhere —
  `ui-monospace, "Cascadia Mono", "SF Mono", Menlo, Consolas, monospace`.
- HUD/menu labels are uppercase, small (≤0.72rem), letter-spacing ≥0.14em.
- Numbers use tabular figures (`font-variant-numeric: tabular-nums`).

## 2. Color

- UI chrome is a **monochrome ink ramp** (`--ink-900 … --ink-500`) plus exactly
  **one accent** (`--acid`, toxic green) and one `--danger` red reserved for
  damage states (low health, game over, hit flash).
- The random per-run content colors (character, gun, gunks, map palette) are
  the only saturated colors on screen. The UI never competes with them — it
  frames them.
- Never introduce a second accent hue into the chrome.

## 3. No glow, no gloss

- UI shadows are **hard offsets** (e.g. `0 3px 0 rgba(0,0,0,0.45)`), never
  blurred `box-shadow` glows; no `text-shadow` glows; no gradients in UI chrome.
- In canvas, entities use **flat layered shading**: flat base fill → darker
  outline → lighter crescent on the upper-left → small specular dot. No
  per-entity gradients. The only gradients allowed: the damage vignette and the
  floor's edge vignette (functional, cached per run).

## 4. Shape language

- **Gunk**: wobbly blob (two-sine silhouette), dark outline, drips hanging
  below, white eyes with dark pupils that track the player, occasional blink.
- **Player**: crisp geometric shape (rolled per run), dark visor aimed at the
  cursor with a light glint, barrel capsule in the gun color, flat flame
  triangles while moving.
- **Bullets**: flat pellets with a short motion tail and a light core dot.
- **Walls**: extruded blocks — a darker side lip offset down-right under the
  top face, bright edge stroke, plus a containment frame + corner brackets.

## 5. Juice inventory (all obey `prefers-reduced-motion`)

Squash-and-stretch spawn pop; hit flash + scale squash on gunks; floor **splat
decals** pooled in Effects (flat, fade over ~4.5 s); particle bursts and rings
on kills; floating score text; screen shake; red vignette flash on damage.
The HUD health bar carries a tick at 50% — the "one hit left" threshold from
Design.md — so the two-hit rule is visible, not just numeric.

## 6. Frames

Panels are flat plates with 1px borders, 4–6px radii, hard offset shadows and
**corner tick brackets** (top-left, bottom-right) in the accent color. The
menu's run preview renders as specimen tags: small-caps label, big value,
muted description, 3px left border in the rolled color.
