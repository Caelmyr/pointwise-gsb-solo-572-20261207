// Floating point premultiplied RGBA rasters. Storage convention:
// Float64Array of length width*height*4, each pixel is [r,g,b,a] with
// 0 <= r,g,b <= a <= 1; fully transparent pixels keep premultiplied RGB = 0.
import {raster} from '../pixels/raster.mjs';

export const MAX_SIDE = 128;
export const EPS = 1e-12;

export function floatRaster(width, height, data) {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw Error('Integer nonempty dimensions required.');
 if (width > MAX_SIDE || height > MAX_SIDE) throw Error(`Float rasters must be at most ${MAX_SIDE} px on the longest edge.`);
 const n = width * height * 4;
 if (!data || data.length !== n) throw Error('Float raster needs one premultiplied RGBA value per pixel.');
 const out = new Float64Array(n);
 for (let i = 0; i < n; i++) {
  const v = Number(data[i]);
  if (!Number.isFinite(v) || v < 0 || v > 1) throw Error('Premultiplied channels must be finite numbers in 0..1.');
  out[i] = v;
 }
 for (let p = 0; p < n; p += 4) {
  const a = out[p + 3];
  for (let c = 0; c < 3; c++) if (out[p + c] > a + EPS) throw Error('Premultiplied RGB cannot exceed alpha.');
  if (a === 0 && (out[p] || out[p + 1] || out[p + 2])) throw Error('Fully transparent premultiplied RGB must be zero.');
 }
 return out;
}

export function blank(width, height) {
 return makeFloat(width, height, new Float64Array(width * height * 4));
}

export function makeFloat(width, height, data) {
 const pixels = floatRaster(width, height, data);
 return {width, height, data: pixels};
}

// RGBA8 (straight, 0..255 bytes) -> premultiplied float working values.
// RGB bytes are divided by 255 with no other colour conversion; source alpha
// is divided by 255 and the layer opacity is applied on top of that.
export function fromRgba8(image, opacity = 1) {
 const checked = raster(image.width, image.height, image.data);
 if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw Error('Layer opacity must be in 0..1.');
 const n = checked.width * checked.height;
 const out = new Float64Array(n * 4);
 for (let i = 0; i < n; i++) {
  const j = 4 * i;
  const a = (checked.data[j + 3] / 255) * opacity;
  const straight = [checked.data[j] / 255, checked.data[j + 1] / 255, checked.data[j + 2] / 255];
  for (let c = 0; c < 3; c++) out[j + c] = straight[c] * a;
  out[j + 3] = a;
 }
 return makeFloat(checked.width, checked.height, out);
}

// Premultiplied float -> straight RGBA8. Unpremultiply, scale by 255 and round
// (half away from zero is irrelevant: exact .5 after /255 cannot occur from
// these rationals, Math.round is the documented rounding). Alpha 0 => all zero.
export function toRgba8(image) {
 const n = image.width * image.height;
 const out = new Uint8ClampedArray(n * 4);
 for (let i = 0; i < n; i++) {
  const j = 4 * i;
  const a = image.data[j + 3];
  if (a === 0) continue;
  for (let c = 0; c < 3; c++) out[j + c] = Math.round((image.data[j + c] / a) * 255);
  out[j + 3] = Math.round(a * 255);
 }
 return raster(image.width, image.height, out);
}

export function cloneFloat(image) {
 return makeFloat(image.width, image.height, new Float64Array(image.data));
}

export function sameSize(a, b) {
 return a.width === b.width && a.height === b.height;
}

export function requireSameSize(a, b) {
 if (!sameSize(a, b)) throw Error('Raster dimensions differ.');
}

export function pixelAt(image, x, y) {
 if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= image.width || y >= image.height) throw Error('Pixel outside raster.');
 const j = 4 * (y * image.width + x);
 return [image.data[j], image.data[j + 1], image.data[j + 2], image.data[j + 3]];
}

// Plain structured data for JSON payloads.
export function floatToJSON(image) {
 floatRaster(image.width, image.height, image.data);
 return {width: image.width, height: image.height, data: Array.from(image.data)};
}

export function floatFromJSON(raw) {
 if (!raw || !Number.isInteger(raw.width) || !Number.isInteger(raw.height) || !Array.isArray(raw.data)) throw Error('Float raster payload needs width, height and a data array.');
 return makeFloat(raw.width, raw.height, floatRaster(raw.width, raw.height, Float64Array.from(raw.data)));
}
