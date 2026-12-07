# Tile Weft — indexed-color texture quilting

Native HTML/CSS/JavaScript only. No business backend, no external libraries.
Run from the project root:

```
python3 serve.py --port 8000
```

Then open <http://localhost:8000/index.html>. The independent narrow (390px)
continue page is <http://localhost:8000/mobile.html>.

## What it does

### Indexed-color jobs (`src/indexed/`)
- Build an indexed job from the current real texture or an imported RGBA8 PNG;
  the longest side is capped at 128 and alpha is restricted to 0/255 this round.
- 1..16 distinct opaque candidate RGB colors; total slot count K = 2..5 where
  slot 0 is the fixed transparent `[0,0,0,0]` slot and at most four opaque
  colors are chosen. Transparent source pixels map to slot 0; opaque pixels can
  never map to the transparent slot (real black is never hidden as alpha).
- Opaque slots are ordered lexicographically after slot 0. Each opaque pixel
  maps to the selected slot with the smallest per-channel squared RGB
  difference; ties take the lexicographically smaller color.
- A finite enumeration (at most the C(16,1..4) subsets) is scored against two
  budget lines: whole-image opaque-pixel RGB/3 mean squared error, and the same
  metric inside an integer rectangle you mark. A window with no opaque original
  pixel is reported as not evaluable, never as error 0.
- The system adopts one feasible, non-dominated palette itself (no menu for you
  to pick from). When neither metric can be best at once, the adopted palette
  and where it loses tone are reported. Tightening the lines until nothing fits
  returns no solution and keeps the original. Every adopted slot is actually
  used; empty slots never pad the count.

### Real color-type-3 PNG (`src/indexed/indexpng.mjs`)
- Genuine PNG color type 3 with IHDR/PLTE/tRNS/IDAT/IEND and a real packed
  index stream — not an RGBA image with a side table.
- Minimum legal bit depth for the slot count (1/2/4, with 8 accepted on
  incoming files in the legal range). Filters 0..4 run on the packed bytes,
  before any index unpacking; row padding bits never become pixels.
- Strict checks: CRC, PLTE length/order, color type/bit depth, tRNS range,
  decompressed length, index `<` PLTE count, IEND and trailing bytes. Slot 0 is
  explicitly alpha 0; omitted later tRNS entries default to 255. Other
  transparent slots or translucent palettes are refused, not silently changed.

### Canvas, rotation and slot identity (`src/canvas/`, `src/indexed/service.mjs`)
- Indexed textures are new sources: integer source windows, four quarter-turn
  rotations, and the existing alpha-0 non-overwriting patch rule.
- A slot edit updates every canvas pixel bound to the same palette identity
  and slot, including copies placed earlier at different positions/rotations.
  Same-RGB ordinary RGBA sources, other palette IDs, and pixels since covered
  by another patch do not follow. Edits change only the slot color — no
  requantizing, reordering or index merging — so two temporarily equal-RGB
  slots keep distinct identities and recover independently.
- A slot edit is one undoable history action. Replay starts from the immutable
  adopted base palette and rebuilds every edit, so the source hash and prior
  history stay valid and the displayed RGBA is always derived from the real
  indices and slots. Frozen quantization error and current post-edit error are
  tracked separately.

### Independent theme desk (`src/indexed/theme.mjs`, section 08)
- Imports only a real indexed PNG plus a replacement palette; it never uses a
  sender's index array, original image or adopted object.
- Replacement is by actual slot number, never by matching current RGB. Slot 0
  stays transparent; other slots only change RGB.
- You mark a foreground and a background pixel; both must be real opaque
  incoming pixels or the purpose stays pending. The signed gray difference is
  foreground minus background (no absolute value). The themed PNG is actually
  generated and the verdict read back from its pixels; a quantization
  certificate on the original cannot pass a theme that no longer marks it.

### Projects and the 390px page
- Save RGBA sources, candidates/unfinished orders, adopted indexed sources,
  slot edits and independent theme jobs. Reopen re-verifies quantization, the
  index plane, the current canvas and theme conclusions from real bytes,
  originals and history. Tampering with a cached `passed` flag, an index cache
  or a source binding cannot bypass verification. Legacy project/1 archives
  still open under the old RGBA-only semantics.

## Tests and deliverables

```
npm test          # node:test unit + integration suite (no browser needed)
npm run artifacts # rebuild artifacts/ and independently read every file back
```

`artifacts/` contains the 7×2 proof originals' two quantized indexed PNGs, the
exact None/Up proof and other-filter images, the real canvas with rotated
copies and the same-color/recover slot edit (RGBA and indexed exports),
same-RGBA/different-index A/B theme PNGs with their themed results, and
re-openable project archives at the two requested moments. `tools/verify-artifacts.mjs`
re-decodes every artifact purely from its bytes.
