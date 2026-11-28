import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// 1. Copy IBM Plex Sans Arabic fonts & OFL.txt into assets/fonts/
const fontsOutDir = path.join(rootDir, 'assets', 'fonts');
fs.mkdirSync(fontsOutDir, { recursive: true });

const fontPkgDir = path.join(rootDir, 'node_modules', '@fontsource', 'ibm-plex-sans-arabic');
const fontFiles = [
  'ibm-plex-sans-arabic-arabic-400-normal.woff2',
  'ibm-plex-sans-arabic-arabic-500-normal.woff2',
  'ibm-plex-sans-arabic-arabic-600-normal.woff2',
  'ibm-plex-sans-arabic-arabic-700-normal.woff2',
  'ibm-plex-sans-arabic-latin-400-normal.woff2',
  'ibm-plex-sans-arabic-latin-500-normal.woff2',
  'ibm-plex-sans-arabic-latin-600-normal.woff2',
  'ibm-plex-sans-arabic-latin-700-normal.woff2'
];

for (const file of fontFiles) {
  fs.copyFileSync(path.join(fontPkgDir, 'files', file), path.join(fontsOutDir, file));
}
fs.copyFileSync(path.join(fontPkgDir, 'LICENSE'), path.join(fontsOutDir, 'OFL.txt'));
console.log(`[assets] Copied ${fontFiles.length} IBM Plex Sans Arabic files + OFL.txt`);

// 2. Build unified icon library: Hand-drawn + Health Icons (CC0) + Tabler Icons (MIT)
const icons = {};

const handDrawn = [
  {
    name: 'synapse',
    tags: ['synapse', 'neurotransmitter', 'dopamine', 'signal', 'nerve', 'receptor'],
    svgInner:
      '<path d="M6 24h10l4-6 3 12 3-6h2" /><circle cx="32" cy="24" r="3" /><path d="M36 16c4 2 6 5 6 8s-2 6-6 8" /><circle cx="31" cy="17" r="1.5" /><circle cx="31" cy="31" r="1.5" />'
  },
  {
    name: 'mitochondria',
    tags: ['mitochondria', 'atp', 'energy', 'cell', 'powerhouse'],
    svgInner:
      '<rect x="6" y="13" width="36" height="22" rx="11" /><path d="M12 24c2-5 5-5 7 0s5 5 7 0 5-5 7 0 3 2 4 0" /><circle cx="15" cy="19" r="1.5" /><circle cx="29" cy="29" r="1.5" />'
  },
  {
    name: 'neuron',
    tags: ['neuron', 'brain-cell', 'axon', 'dendrite', 'impulse'],
    svgInner:
      '<circle cx="16" cy="24" r="6" /><circle cx="16" cy="24" r="2" /><path d="M16 18V9m0 30v-9m-6-6H4m7-5-4-4m4 14-4 4" /><path d="M22 24h14l4-4m-4 4 4 4" />'
  },
  {
    name: 'cell',
    tags: ['cell', 'nucleus', 'biology', 'membrane', 'organelle'],
    svgInner:
      '<path d="M24 6c11 0 18 7 18 18s-7 18-18 18S6 35 6 24 13 6 24 6z" /><circle cx="24" cy="24" r="6" /><circle cx="24" cy="24" r="2" /><circle cx="14" cy="17" r="1.5" /><circle cx="33" cy="18" r="1.5" /><circle cx="32" cy="32" r="2" />'
  },
  {
    name: 'dopamine',
    tags: ['dopamine', 'molecule', 'hormone', 'chemical', 'serotonin', 'cortisol', 'melatonin'],
    svgInner:
      '<polygon points="16,16 23,12 30,16 30,24 23,28 16,24" /><path d="M30 16l6-3 5 3v7" /><path d="M16 16l-5-3m5 11l-5 3" /><circle cx="11" cy="13" r="2" /><circle cx="11" cy="27" r="2" /><circle cx="41" cy="25" r="2" />'
  },
  {
    name: 'wave',
    tags: ['wave', 'frequency', 'sound', 'light', 'photon', 'radiation', 'oscillation'],
    svgInner:
      '<path d="M4 24c4-12 8-12 12 0s8 12 12 0 8-12 12 0 4 6 4 0" /><path d="M4 34h40" stroke-dasharray="3 3" opacity="0.5" />'
  },
  {
    name: 'prism',
    tags: ['prism', 'spectrum', 'refraction', 'optics', 'color', 'rainbow'],
    svgInner:
      '<polygon points="24,8 40,38 8,38" /><path d="M4 26l12-2m15-2l13-4m-11 8l11 0m-13 4l13 4" />'
  },
  {
    name: 'gravity',
    tags: ['gravity', 'orbit', 'planet', 'space', 'mass', 'blackhole'],
    svgInner:
      '<circle cx="24" cy="24" r="6" /><ellipse cx="24" cy="24" rx="18" ry="8" transform="rotate(-25 24 24)" /><circle cx="38" cy="17" r="2.5" />'
  },
  {
    name: 'lens',
    tags: ['lens', 'zoom', 'microscope', 'focus', 'magnify'],
    svgInner:
      '<circle cx="21" cy="21" r="12" /><circle cx="21" cy="21" r="6" stroke-dasharray="3 3" /><path d="M30 30l11 11" />'
  },
  {
    name: 'sleep',
    tags: ['sleep', 'night', 'dream', 'melatonin', 'circadian', 'rest'],
    svgInner:
      '<path d="M31 12a13 13 0 1 0 9 20A11 11 0 0 1 31 12z" /><path d="M33 10h6l-6 6h6" />'
  },
  {
    name: 'question',
    tags: ['question', 'why', 'mystery', 'curiosity', 'think'],
    svgInner:
      '<circle cx="24" cy="24" r="17" /><path d="M19 19a5 5 0 1 1 7 4.5c-1.5.8-2 1.8-2 3.5" /><circle cx="24" cy="33" r="1.5" />'
  },
  {
    name: 'pulse',
    tags: ['pulse', 'heartbeat', 'ecg', 'vital', 'activity'],
    svgInner:
      '<path d="M4 24h9l4-11 6 22 5-16 4 5h12" />'
  }
];

for (const item of handDrawn) {
  icons[item.name] = {
    name: item.name,
    source: 'hand-drawn',
    licence: 'MIT (Hand-drawn for Reel Studio)',
    mode: 'stroke',
    viewBox: '0 0 48 48',
    svgInner: item.svgInner,
    tags: item.tags
  };
}

const healthRoot = path.join(rootDir, 'node_modules', 'healthicons', 'public', 'icons', 'svg', 'outline');
const healthSelection = [
  { file: 'body/body.svg', name: 'body', tags: ['human', 'person', 'anatomy', 'silhouette', 'torso'] },
  { file: 'body/neurology.svg', name: 'brain', tags: ['brain', 'mind', 'cognition', 'memory', 'neurology', 'head'] },
  { file: 'body/heart-organ.svg', name: 'heart', tags: ['heart', 'cardiac', 'circulation', 'pump', 'blood-pump'] },
  { file: 'body/lungs.svg', name: 'lungs', tags: ['lungs', 'breathing', 'oxygen', 'respiratory', 'air'] },
  { file: 'body/stomach.svg', name: 'stomach', tags: ['stomach', 'digestion', 'gut', 'acid'] },
  { file: 'body/kidneys.svg', name: 'kidney', tags: ['kidney', 'kidneys', 'filter', 'renal'] },
  { file: 'body/liver.svg', name: 'liver', tags: ['liver', 'metabolism', 'detox'] },
  { file: 'body/dna.svg', name: 'dna', tags: ['dna', 'gene', 'genetics', 'genome', 'helix', 'rna'] },
  { file: 'body/blood-cells.svg', name: 'blood-cells', tags: ['blood', 'rbc', 'wbc', 'plasma', 'cells'] },
  { file: 'body/blood-drop.svg', name: 'blood-drop', tags: ['blood-drop', 'hemoglobin', 'glucose'] },
  { file: 'body/blood-vessel.svg', name: 'blood-vessel', tags: ['vessel', 'artery', 'vein', 'capillary'] },
  { file: 'body/bacteria.svg', name: 'bacteria', tags: ['bacteria', 'microbe', 'germ', 'microbiome'] },
  { file: 'body/antibody.svg', name: 'antibody', tags: ['antibody', 'immune', 'immunity', 'defense'] },
  { file: 'body/eye.svg', name: 'eye', tags: ['eye', 'vision', 'retina', 'sight', 'pupil'] },
  { file: 'body/ear.svg', name: 'ear', tags: ['ear', 'hearing', 'cochlea', 'audio'] },
  { file: 'body/bone.svg', name: 'bone', tags: ['bone', 'skeleton', 'calcium'] },
  { file: 'body/spine.svg', name: 'spine', tags: ['spine', 'vertebrae', 'spinal-cord', 'back'] },
  { file: 'body/skull.svg', name: 'skull', tags: ['skull', 'cranium', 'head-bone'] },
  { file: 'body/tooth.svg', name: 'tooth', tags: ['tooth', 'enamel', 'dental'] },
  { file: 'body/pancreas.svg', name: 'pancreas', tags: ['pancreas', 'insulin', 'diabetes'] },
  { file: 'body/thyroid.svg', name: 'thyroid', tags: ['thyroid', 'gland', 'hormone'] },
  { file: 'body/nerve.svg', name: 'nerve', tags: ['nerve', 'nervous-system', 'pain'] },
  { file: 'body/enzyme.svg', name: 'enzyme', tags: ['enzyme', 'catalyst', 'protein'] },
  { file: 'body/cell-nuclei.svg', name: 'cell-nuclei', tags: ['nuclei', 'tissue', 'mitosis'] },
  { file: 'devices/microscope.svg', name: 'microscope', tags: ['microscope', 'lab', 'science', 'research'] },
  { file: 'devices/thermometer.svg', name: 'thermometer', tags: ['temperature', 'heat', 'fever', 'feverish'] },
  { file: 'devices/stethoscope.svg', name: 'stethoscope', tags: ['doctor', 'medical', 'checkup'] },
  { file: 'medications/medicines.svg', name: 'pill', tags: ['pill', 'medicine', 'drug', 'capsule', 'caffeine'] },
  { file: 'devices/syringe.svg', name: 'syringe', tags: ['syringe', 'vaccine', 'injection'] },
  { file: 'symbols/virus.svg', name: 'virus', tags: ['virus', 'infection', 'pathogen'] }
];

function extractSvgInner(svgText) {
  const vbMatch = svgText.match(/viewBox="([^"]+)"/i);
  const viewBox = vbMatch ? vbMatch[1] : '0 0 24 24';
  const inner = svgText
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .replace(/<path stroke="none" d="M0 0h24v24H0z" fill="none"\s*\/?>/gi, '')
    .trim();
  return { viewBox, svgInner: inner };
}

for (const item of healthSelection) {
  const full = path.join(healthRoot, item.file);
  if (!fs.existsSync(full)) {
    console.warn(`[assets] Missing healthicon: ${item.file}`);
    continue;
  }
  const raw = fs.readFileSync(full, 'utf8');
  const { viewBox, svgInner } = extractSvgInner(raw);
  icons[item.name] = {
    name: item.name,
    source: 'healthicons',
    licence: 'CC0-1.0',
    mode: 'fill',
    viewBox,
    svgInner,
    tags: item.tags
  };
}

const tablerRoot = path.join(rootDir, 'node_modules', '@tabler', 'icons', 'icons', 'outline');
const tablerSelection = [
  { file: 'atom.svg', name: 'atom', tags: ['atom', 'physics', 'quantum', 'electron', 'proton'] },
  { file: 'bolt.svg', name: 'lightning', tags: ['bolt', 'electricity', 'spark', 'electric', 'charge', 'flash'] },
  { file: 'sun.svg', name: 'sun', tags: ['sun', 'solar', 'uv', 'daylight', 'vitamin-d'] },
  { file: 'moon.svg', name: 'moon', tags: ['moon', 'night', 'lunar', 'dark'] },
  { file: 'clock.svg', name: 'clock', tags: ['clock', 'time', 'hour', 'timer', 'circadian'] },
  { file: 'shield.svg', name: 'shield', tags: ['shield', 'protection', 'defense', 'immunity', 'security'] },
  { file: 'flame.svg', name: 'fire', tags: ['fire', 'flame', 'burn', 'calorie', 'energy', 'heat'] },
  { file: 'droplet.svg', name: 'water', tags: ['water', 'drop', 'liquid', 'h2o', 'hydration'] },
  { file: 'battery-charging.svg', name: 'battery', tags: ['battery', 'charge', 'power', 'store'] },
  { file: 'cpu.svg', name: 'chip', tags: ['cpu', 'chip', 'processor', 'computer', 'ai', 'network'] },
  { file: 'scale.svg', name: 'scale', tags: ['scale', 'balance', 'equilibrium', 'weight', 'compare'] },
  { file: 'check.svg', name: 'check', tags: ['check', 'done', 'yes', 'correct', 'verify'] },
  { file: 'alert-triangle.svg', name: 'warning', tags: ['warning', 'alert', 'danger', 'risk', 'stress'] },
  { file: 'chart-line.svg', name: 'chart', tags: ['chart', 'graph', 'trend', 'data', 'growth'] },
  { file: 'stack-2.svg', name: 'layers', tags: ['layers', 'stack', 'depth', 'levels'] },
  { file: 'sparkles.svg', name: 'spark', tags: ['spark', 'magic', 'reaction', 'glow'] },
  { file: 'telescope.svg', name: 'telescope', tags: ['telescope', 'astronomy', 'universe', 'stars'] },
  { file: 'magnet.svg', name: 'magnet', tags: ['magnet', 'magnetic', 'field', 'attraction'] },
  { file: 'flask.svg', name: 'flask', tags: ['flask', 'chemistry', 'experiment', 'solution'] },
  { file: 'leaf.svg', name: 'leaf', tags: ['leaf', 'plant', 'photosynthesis', 'nature', 'green'] },
  { file: 'bulb.svg', name: 'bulb', tags: ['bulb', 'idea', 'insight', 'thought', 'light'] },
  { file: 'lock.svg', name: 'lock', tags: ['lock', 'secure', 'block', 'inhibit'] },
  { file: 'key.svg', name: 'key', tags: ['key', 'unlock', 'receptor', 'trigger'] },
  { file: 'gauge.svg', name: 'meter', tags: ['gauge', 'meter', 'speed', 'pressure', 'level'] },
  { file: 'rocket.svg', name: 'rocket', tags: ['rocket', 'launch', 'fast', 'boost'] },
  { file: 'arrow-right.svg', name: 'arrow', tags: ['arrow', 'direction', 'next', 'flow'] },
  { file: 'refresh.svg', name: 'cycle', tags: ['cycle', 'loop', 'repeat', 'recycle'] },
  { file: 'coffee.svg', name: 'coffee', tags: ['coffee', 'caffeine', 'drink', 'cup'] },
  { file: 'snowflake.svg', name: 'cold', tags: ['cold', 'ice', 'freeze', 'winter'] },
  { file: 'wind.svg', name: 'wind', tags: ['wind', 'air', 'breeze', 'gas'] },
  { file: 'ear.svg', name: 'sound', tags: ['sound', 'listen', 'vibration'] },
  { file: 'wifi.svg', name: 'signal', tags: ['signal', 'wireless', 'transmit', 'wave'] },
  { file: 'device-mobile.svg', name: 'phone', tags: ['phone', 'screen', 'blue-light', 'notification'] },
  { file: 'bell.svg', name: 'bell', tags: ['bell', 'notification', 'alarm', 'alert'] },
  { file: 'compass.svg', name: 'compass', tags: ['compass', 'direction', 'navigation'] },
  { file: 'hourglass.svg', name: 'hourglass', tags: ['hourglass', 'duration', 'wait', 'aging'] },
  { file: 'activity.svg', name: 'activity', tags: ['activity', 'rhythm', 'vital', 'graph'] },
  { file: 'bed.svg', name: 'bed', tags: ['bed', 'rest', 'sleep-cycle'] },
  { file: 'apple.svg', name: 'food', tags: ['food', 'nutrition', 'fruit', 'sugar'] }
];

for (const item of tablerSelection) {
  const full = path.join(tablerRoot, item.file);
  if (!fs.existsSync(full)) {
    console.warn(`[assets] Missing tabler icon: ${item.file}`);
    continue;
  }
  const raw = fs.readFileSync(full, 'utf8');
  const { viewBox, svgInner } = extractSvgInner(raw);
  icons[item.name] = {
    name: item.name,
    source: 'tabler',
    licence: 'MIT',
    mode: 'stroke',
    viewBox,
    svgInner,
    tags: item.tags
  };
}

const iconsOutDir = path.join(rootDir, 'assets', 'icons');
fs.mkdirSync(iconsOutDir, { recursive: true });
const library = {
  version: 1,
  licences: {
    'hand-drawn': 'MIT (Hand-drawn for Reel Studio)',
    healthicons: 'CC0-1.0 (https://healthicons.org)',
    tabler: 'MIT (https://tabler.io/icons)'
  },
  count: Object.keys(icons).length,
  icons
};

fs.writeFileSync(path.join(iconsOutDir, 'library.json'), JSON.stringify(library, null, 2), 'utf8');
console.log(`[assets] Built assets/icons/library.json with ${library.count} icons.`);
