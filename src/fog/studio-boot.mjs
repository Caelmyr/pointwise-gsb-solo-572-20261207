import { mountStudio } from './studio.mjs';

const root = document.getElementById('fog-studio');
if (!root) throw new Error('Tile Weft fog boot: missing #fog-studio mount point.');
mountStudio(root, { compact: document.body.dataset.compact === '1' });
