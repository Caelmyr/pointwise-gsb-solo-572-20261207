# Tile Weft — swappable-background layer compositing

The original texture-quilting workbench (`index.html`) is unchanged. This adds
a second, independent job: real layer compositing whose background can be
replaced, plus a lossy finite-layer handoff format and a standalone
re-background receiver. Everything runs on native HTML/CSS/JavaScript and
browser APIs — no framework, CDN, build step or business backend.

## Run

```sh
python3 serve.py --port 8000     # then open http://localhost:8000/layers.html
node --test --test-reporter=tap  # 122 regression tests, no install needed
node tools/generate-deliverables.mjs   # rebuild deliverables/
```

## Pages

- `layers.html` — layer workbench. Import RGBA8 PNGs (or the current quilt
  PNG) as same-size layers, edit visibility/opacity/mode/order/pixels, see the
  real composite, run the autonomous handoff, export PNGs on both backgrounds.
- `receiver.html` — independent entry. Opens only a delivered handoff package
  plus your own opaque background PNG, recomposites from the package's own
  float pixels, and answers the signed red-minus-green availability query.
- `index.html` — the original quilt workbench, preserved with its old project
  and PNG semantics.

## Compositing contract

Layers keep straight RGBA8 source pixels. Working pixels are premultiplied
Float64: RGB bytes are divided by 255 with no other colour conversion; source
alpha is divided by 255 and multiplied by the layer opacity. Invariants:
finite numbers, `0 <= R,G,B <= alpha <= 1`, and fully transparent pixels have
premultiplied RGB exactly zero. Nothing is quantised between composites;
unpremultiply, scale by 255 and round only when exporting a PNG (alpha 0
exports all zero).

For background premultiplied `P`/alpha `a` and upper `Q`/alpha `b`, per
channel:

```
alpha    = b + (1-b) a
normal   = Q + (1-b) P
multiply = (1-b) P + (1-a) Q + P Q
```

The formulas define behaviour over a transparent background too; multiply is
never pre-baked onto an opaque backing, and a merged group is never disguised
as an original operation.

## Handoff

Visible layers are split into adjacent consecutive groups (no reordering,
dropped or reused layers). A single-layer group keeps its real mode and
premultiplied pixels; a multi-layer group is composited once on full
transparency, in original order and modes, then handed over as one `normal`
layer carrying the resulting float premultiplied image. All groups are played
bottom to top in their own modes.

For maximum handed layers `K` and two opaque backgrounds A/B, the engine
enumerates every legal adjacent partition, measures each against the reference
stack recomputed from scratch on each background, and keeps the feasible
double-error non-dominated set. Error is the mean over all pixels and RGB
channels of squared float differences in 0..1 working values, with a 1e-9
hard-line tolerance. The system adopts one package deterministically (smallest
worst normalised error, then total, then fewer groups, then cut pattern); the
user never picks cut points. With no feasible partition the previous
delivered package is retained and the preview is not treated as delivered.

The package (`Tile Weft Handoff/1`, independent JSON) stores size, group
order, mode and the real float premultiplied pixels, validated for mode,
finite numbers, `0 <= RGB <= alpha <= 1`, full size and partition evidence.
It generates a real PNG on any background without the sender's sources,
hidden layers, project or cache. A checksum rejects tampered payloads, so an
injected cached "passed" flag cannot inherit an old verdict.

## Calibration (committed under `deliverables/`)

Three real opaque 2×2 PNGs — red, yellow, blue bottom to top, opacity 1/2, all
multiply — with red background A, blue background B, `K=2`, lines `A=1/20`,
`B=3/50`. The two non-dominated packages are exactly:

| partition | A error | B error |
|---|---|---|
| merge bottom two, blue stays multiply | 1/192 | 5/96 |
| red stays multiply, merge top two | 1/24 | 3/64 |

The all-in-one merge is `(1/96, 5/96)` and is dominated by the first. No
solution exists for `K=2, A=1/100, B=1/20` or `K=1, A=1/100, B=3/50`. On an
all-green background at `(0,0)` the bottom-merge package recomposites to
`(3/8, 1/4, 0)` with signed `R-G = +1/8` (usable at threshold 1/16), while the
top-merge package gives `(1/4, 3/8, 1/4)` with `R-G = -1/8` (not usable; the
sign is never absolute). These are recomputed from real pixels, not a fixed
branch.

## Layout map

- `src/layers/float.mjs` — premultiplied Float64 raster, RGBA8 conversion.
- `src/layers/composite.mjs` — normal/multiply formulas and stack playback.
- `src/layers/project.mjs` — layer model, edits, undo/redo, job inputs.
- `src/layers/handoff.mjs` — partitions, errors, Pareto set, adoption.
- `src/layers/package.mjs` — package format, validation, standalone PNG.
- `src/layers/receiver.mjs` — independent re-background use and signed query.
- `src/layers/archive.mjs` — editable project save/open, separate from packages.
- `test/layers-*.test.mjs` — 62 layer tests alongside the 60 legacy tests.
