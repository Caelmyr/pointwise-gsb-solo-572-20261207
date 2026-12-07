import {parsePackage} from './package.mjs';
import {evaluatePixel, fullComposite, checkBackground} from './receiver.mjs';
import {toRgba8} from './float.mjs';
import {decodePlatformPNG, encodePNG} from '../archive/png.mjs';
import {raster} from '../pixels/raster.mjs';

const $ = id => document.getElementById(id);
let pkg = null;
let background = null;

function safely(fn) {try {return fn();} catch (e) {$('error').textContent = e.message; return null;}}
function show(canvas, image) {
 canvas.width = image.width; canvas.height = image.height;
 const rgba = toRgba8(image);
 canvas.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(rgba.data), rgba.width, rgba.height), 0, 0);
}
function status() {
 $('status').textContent = pkg ? (background ? 'Package and background ready.' : 'Package loaded; awaiting an opaque background.') : 'Awaiting a delivered package.';
}
function renderIfReady() {
 if (!pkg || !background) return;
 const result = fullComposite(pkg, background);
 if (result.ready) show($('result'), result.image);
}
$('open-package').onchange = async e => safely(async () => {
 pkg = parsePackage(await e.target.files[0].text());
 background = null;
 $('evidence').textContent = JSON.stringify({
  format: pkg.raw.format, width: pkg.width, height: pkg.height,
  groups: pkg.groups.map(g => ({index: g.index, mode: g.mode, sourceLayers: g.sourceLayers})),
  senderErrors: pkg.errors,
  note: 'Sender error evidence is traceability only; it does not certify this new background.'
 }, null, 2);
 status(); e.target.value = '';
});
$('open-bg').onchange = async e => safely(async () => {
 const image = await decodePlatformPNG(new Uint8Array(await e.target.files[0].arrayBuffer()));
 background = raster(image.width, image.height, image.data);
 if (pkg) {
  const check = checkBackground(background, pkg);
  if (!check.ready) {background = null; throw Error(check.reason === 'background-size' ? 'Background size does not match the package.' : 'Background must be opaque.');}
 }
 status(); renderIfReady(); e.target.value = '';
});
$('query').onclick = () => safely(() => {
 if (!pkg) throw Error('Open a delivered package first.');
 const verdict = evaluatePixel(pkg, background, Number($('qx').value), Number($('qy').value), Number($('qth').value));
 $('verdict').textContent = JSON.stringify(verdict, null, 2);
});
$('export-png').onclick = () => safely(() => {
 if (!pkg || !background) throw Error('Both the package and an opaque background are required.');
 const result = fullComposite(pkg, background);
 if (!result.ready) throw Error('Background is not ready: ' + result.reason);
 const a = document.createElement('a');
 const url = URL.createObjectURL(new Blob([encodePNG(toRgba8(result.image))], {type: 'image/png'}));
 a.href = url; a.download = 'tile-weft-rebackground.png'; a.click();
 setTimeout(() => URL.revokeObjectURL(url), 500);
});
status();
