// Floating point premultiplied layer compositing. All work stays in Float64
// premultiplied RGBA; nothing is quantised between composites.
//
// With background premultiplied colour P / alpha a and upper premultiplied
// colour Q / alpha b, per channel:
//   out alpha = b + (1-b) a
//   normal    = Q + (1-b) P
//   multiply  = (1-b) P + (1-a) Q + P*Q
// The formulas also define behaviour over a transparent background.
import {blank, makeFloat, requireSameSize, floatRaster, cloneFloat} from './float.mjs';

export const MODES = ['normal', 'multiply'];

export function checkMode(mode) {
 if (!MODES.includes(mode)) throw Error(`Blend mode must be one of: ${MODES.join(', ')}.`);
 return mode;
}

// Composite one premultiplied image over another. Both images already carry
// their layer opacity in their premultiplied values.
export function compositeOver(base, upper, mode = 'normal') {
 checkMode(mode);
 requireSameSize(base, upper);
 const n = base.width * base.height;
 const out = new Float64Array(n * 4);
 for (let i = 0; i < n; i++) {
  const j = 4 * i;
  const a = base.data[j + 3], b = upper.data[j + 3];
  const alpha = b + (1 - b) * a;
  for (let c = 0; c < 3; c++) {
   const P = base.data[j + c], Q = upper.data[j + c];
   out[j + c] = mode === 'normal'
    ? Q + (1 - b) * P
    : (1 - b) * P + (1 - a) * Q + P * Q;
  }
  out[j + 3] = alpha;
 }
 return makeFloat(base.width, base.height, floatRaster(base.width, base.height, out));
}

// Full stack over an explicit premultiplied background (may be fully
// transparent). Layers carry visibility, opacity and mode; invisible layers
// are skipped exactly as the player must skip them.
export function composeStack(width, height, layers, background = null) {
 let acc = background ? cloneFloat(background) : blank(width, height);
 for (const layer of layers) {
  if (layer.visible === false) continue;
  requireSameSize(acc, layer.image);
  acc = compositeOver(acc, layer.image, layer.mode);
 }
 return acc;
}
