// Tile Weft — canonical 2x2 proof used by the regression suite, the artifact
// bake and the independent artifact verifier. The SOLVER itself is generic and
// never reads this module; this file only fixes the acceptance proof data.

import { solid, source } from '../pixels/service.mjs';

export const PROOF = {
  width: 2,
  height: 2,
  intervals: [[0, 1], [1, 2], [2, 3]],
  multipliers: [1, 1, 1],
  colors: {
    red: [255, 0, 0, 255],
    yellow: [255, 255, 0, 255],
    blue: [0, 0, 255, 255],
    greenObject: [0, 255, 0, 255],
    editedRedPixel: [190, 24, 48, 255],
  },
  k: 2,
  dA: 1,
  dB: 2,
  limitA: 1 / 40,
  limitB: 1 / 50,
  entityDepth: 3 / 2,
  entityX: 0,
  entityY: 0,
  entityLowerBound: 0,
};

// Exact expected MSEs (mean over 4 pixels * 3 channels).
export const PROOF_ERRORS = {
  // Merge first two segments, keep last: groups [[0,1],[2]]
  mergeFirstTwo: { a: 1 / 48, b: 1 / 192 },
  // Keep first segment, merge last two: groups [[0],[1,2]]
  keepFirstMergeLastTwo: { a: 0, b: 1 / 64 },
  // Merge all three: groups [[0,1,2]]
  mergeAll: { a: 1 / 36, b: 1 / 24 },
};

// Exact signed R-G pack differences for the green object at d=3/2, pixel (0,0).
export const PROOF_PACKS = {
  mergeFirstTwo: 0.5 - (3 * Math.SQRT2) / 8,
  keepFirstMergeLastTwo: 0.5 - Math.SQRT2 / 4,
};

export const GROUPING_SIGNATURES = {
  mergeFirstTwo: [[0, 1], [2]],
  keepFirstMergeLastTwo: [[0], [1, 2]],
  mergeAll: [[0, 1, 2]],
};

export function proofSources(edited = false) {
  const red = solid(PROOF.width, PROOF.height, PROOF.colors.red);
  if (edited) {
    // Real pixel change at (1,1) of the red source.
    const i = (1 * PROOF.width + 1) * 4;
    red.data.splice(i, 4, ...PROOF.colors.editedRedPixel);
  }
  return {
    'proof-red': source('proof-red', red),
    'proof-yellow': source('proof-yellow', solid(PROOF.width, PROOF.height, PROOF.colors.yellow)),
    'proof-blue': source('proof-blue', solid(PROOF.width, PROOF.height, PROOF.colors.blue)),
  };
}

// Build the proof model. `images` may be supplied as decoded real PNGs:
// { red: raster, yellow: raster, blue: raster } with optional names/files.
export function buildProofModel(options = {}) {
  const { images = null, edited = false, settings = null } = options;
  let sources;
  if (images) {
    sources = {
      'proof-red': { id: 'proof-red', name: 'red-2x2.png', file: 'sources/red-2x2.png', hash: source('x', images.red).hash, image: images.red },
      'proof-yellow': { id: 'proof-yellow', name: 'yellow-2x2.png', file: 'sources/yellow-2x2.png', hash: source('x', images.yellow).hash, image: images.yellow },
      'proof-blue': { id: 'proof-blue', name: 'blue-2x2.png', file: 'sources/blue-2x2.png', hash: source('x', images.blue).hash, image: images.blue },
    };
  } else {
    sources = proofSources(edited);
  }
  const segments = PROOF.intervals.map(([near, far], i) => ({
    id: `proof-seg-${i + 1}`,
    near,
    far,
    multiplier: PROOF.multipliers[i],
    sourceId: ['proof-red', 'proof-yellow', 'proof-blue'][i],
  }));
  return {
    sources,
    draft: { width: PROOF.width, height: PROOF.height, segments },
    settings: settings ?? {
      k: PROOF.k, dA: PROOF.dA, dB: PROOF.dB,
      limitA: PROOF.limitA, limitB: PROOF.limitB,
    },
  };
}

export function greenObjectImage() {
  return solid(PROOF.width, PROOF.height, PROOF.colors.greenObject);
}

export function findCandidate(result, signature) {
  const key = JSON.stringify(signature);
  const found = result.candidates.find((c) => JSON.stringify(c.grouping) === key);
  if (!found) throw new Error(`Proof grouping not enumerated: ${key}`);
  return found;
}

export function approx(actual, expected, tolerance = 1e-9) {
  return Math.abs(actual - expected) <= tolerance;
}
