// Independent re-background use entry. Opens only a real delivered handoff
// package plus the user's own opaque background PNG, recomposites the full
// image from the package's own float pixels, and answers availability
// questions from THIS composite. Sender error stamps never certify a new use.
import {recompose} from './package.mjs';
import {pixelAt} from './float.mjs';
import {raster} from '../pixels/raster.mjs';

export function checkBackground(backgroundImage, pkg) {
 if (!backgroundImage) return {ready: false, reason: 'background-missing'};
 const image = raster(backgroundImage.width, backgroundImage.height, backgroundImage.data);
 if (image.width !== pkg.width || image.height !== pkg.height) return {ready: false, reason: 'background-size'};
 if (image.data.some((v, i) => i % 4 === 3 && v !== 255)) return {ready: false, reason: 'background-not-opaque'};
 return {ready: true, image};
}

// Signed minimum difference rule: red channel minus green channel at one
// actual pixel, evaluated on the actual float composite for this background.
// No absolute value; threshold must be met with the real sign.
export function evaluatePixel(pkg, backgroundImage, x, y, threshold = 1 / 16) {
 const bg = checkBackground(backgroundImage, pkg);
 if (!bg.ready) return {status: 'pending', reason: bg.reason, threshold};
 if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= pkg.width || y >= pkg.height) {
  return {status: 'pending', reason: 'position-out-of-bounds', x, y, threshold};
 }
 const composite = recompose(pkg, bg.image);
 const [r, g, b, a] = pixelAt(composite, x, y);
 const difference = r - g; // signed, never abs()
 return {
  status: 'evaluated', x, y, threshold,
  pixel: {r, g, b, a},
  redMinusGreen: difference,
  // Usable only if the signed difference reaches the positive threshold.
  usable: difference >= threshold - 1e-12,
  basis: 'Actual float premultiplied composite on the supplied background; sender error stamps are not consulted.'
 };
}

export function fullComposite(pkg, backgroundImage) {
 const bg = checkBackground(backgroundImage, pkg);
 if (!bg.ready) return {ready: false, reason: bg.reason};
 return {ready: true, image: recompose(pkg, bg.image)};
}
