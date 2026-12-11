import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
const defaultRoot = path.dirname(path.dirname(script));
const numbered = (prefix, count) => Array.from({length: count}, (_, i) => prefix + String(i + 1).padStart(2, '0'));
const ids = ['MASHA', 'MADINA', ...numbered('P', 12), ...numbered('G', 8), ...numbered('MK', 6),
  ...numbered('UN', 6), ...numbered('OF', 4), ...numbered('ST', 4)];
const sheets = ['leads', 'study', 'work', 'family', 'courtyard', 'bazaar'];

async function readJson(root, name) {
  return JSON.parse(await readFile(path.join(root, name), 'utf8'));
}

export async function verifyAssets({root = defaultRoot, runtime = false} = {}) {
  const manifest = await readJson(root, 'tools/asset_hashes.json');
  const required = [
    'cast/index.json', 'style/STYLE.md', 'editorial/standard.txt', 'editorial/short_video_rules.json',
    ...sheets.map(name => 'style/' + name + '.png'),
    ...ids.flatMap(id => [`cast/cards/${id}.json`, `cast/references/${id}.png`,
      `cast/packs/${id}/turnaround.png`, `cast/packs/${id}/emotions.png`])
  ];
  const full = [...required, 'cast/START.html', 'editorial/Short_Videos_Research_Register.docx',
    'editorial/Scientific_Basis_Short_Videos_Stage_1.docx'];
  for (const name of runtime ? required : full) {
    if (!Object.hasOwn(manifest, name)) throw new Error('Missing manifest entry: ' + name);
  }
  for (const name of runtime ? required : Object.keys(manifest)) {
    const bytes = await readFile(path.join(root, name));
    if (name.startsWith('cast/packs/') && (bytes.length < 24 ||
        bytes.readUInt32BE(0) !== 0x89504e47 || Math.min(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) < 1024)) {
      throw new Error('Invalid model sheet PNG or resolution: ' + name);
    }
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== manifest[name]) throw new Error('Changed asset: ' + name);
  }
  const {characters} = await readJson(root, 'cast/index.json');
  const observed = new Set(characters.map(row => row.id));
  if (characters.length !== ids.length || !ids.every(id => observed.has(id))) {
    throw new Error('Expected exactly the 42 approved character IDs');
  }
  for (const row of characters) {
    const cardName = 'cards/' + row.id + '.json';
    const portrait = 'references/' + row.id + '.png';
    if (row.card !== cardName || row.reference !== portrait) throw new Error('Index paths: ' + row.id);
    const card = await readJson(root, 'cast/' + cardName);
    if (card.id !== row.id || card.animator?.reference !== portrait) throw new Error('Card reference: ' + row.id);
    for (const sheet of ['turnaround', 'emotions']) {
      const expected = `packs/${row.id}/${sheet}.png`;
      if (row.pack?.[sheet] !== expected || card.animator?.pack?.[sheet] !== expected) {
        throw new Error('Model sheet path: ' + expected);
      }
    }
    for (const role of ['casting', 'writer', 'animator', 'sound']) {
      if (!card[role] || Object.keys(card[role]).length === 0) throw new Error('Missing ' + role + ': ' + row.id);
    }
  }
  return {characters: ids.length, portraits: ids.length, styleSheets: sheets.length, mode: runtime ? 'runtime' : 'full'};
}

if (process.argv[1] && path.resolve(process.argv[1]) === script) {
  try {
    const args = process.argv.slice(2);
    if (args.some(arg => arg !== '--runtime')) throw new Error('Usage: node tools/check_assets.mjs [--runtime]');
    const result = await verifyAssets({runtime: args.includes('--runtime')});
    console.log('OK ' + JSON.stringify(result));
  } catch (error) {
    console.error('FAIL: ' + error.message);
    process.exitCode = 1;
  }
}
