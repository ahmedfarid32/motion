import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../config.mjs';

let cachedLibrary = null;

export function loadIconLibrary() {
  if (cachedLibrary) return cachedLibrary;
  const file = path.join(ROOT_DIR, 'assets', 'icons', 'library.json');
  cachedLibrary = JSON.parse(fs.readFileSync(file, 'utf8'));
  return cachedLibrary;
}

export function listAvailableIconNames() {
  const lib = loadIconLibrary();
  return Object.keys(lib.icons);
}

export function resolveIconName(noun) {
  const lib = loadIconLibrary();
  const icons = lib.icons;
  if (!noun || typeof noun !== 'string') return 'spark';

  const clean = noun
    .toLowerCase()
    .trim()
    .replace(/[_\s]+/g, '-')
    .replace(/[^a-z0-9-]/g, '');

  if (!clean) return 'spark';
  if (icons[clean]) return clean;

  const singular = clean.endsWith('ies')
    ? clean.slice(0, -3) + 'y'
    : clean.endsWith('es')
      ? clean.slice(0, -2)
      : clean.endsWith('s')
        ? clean.slice(0, -1)
        : clean;

  if (icons[singular]) return singular;

  for (const [name, entry] of Object.entries(icons)) {
    if (entry.tags?.includes(clean) || entry.tags?.includes(singular)) {
      return name;
    }
  }

  for (const [name, entry] of Object.entries(icons)) {
    if (name.includes(singular) || singular.includes(name)) return name;
    if (entry.tags?.some((t) => t.includes(singular) || singular.includes(t))) {
      return name;
    }
  }

  return 'spark';
}

export function extractProjectIcons(scenes) {
  const lib = loadIconLibrary();
  const used = {};
  const addIcon = (rawName) => {
    const resolved = resolveIconName(rawName);
    if (!used[resolved] && lib.icons[resolved]) {
      used[resolved] = lib.icons[resolved];
    }
    return resolved;
  };

  for (const scene of scenes || []) {
    if (scene.icon) scene.icon = addIcon(scene.icon);
    if (scene.targetIcon) scene.targetIcon = addIcon(scene.targetIcon);
    if (scene.secondaryIcon) scene.secondaryIcon = addIcon(scene.secondaryIcon);
    if (scene.organ) scene.organ = addIcon(scene.organ);
    if (Array.isArray(scene.items)) {
      for (const item of scene.items) {
        if (item && typeof item === 'object' && item.icon) {
          item.icon = addIcon(item.icon);
        }
      }
    }
    if (Array.isArray(scene.steps)) {
      for (const step of scene.steps) {
        if (step && typeof step === 'object' && step.icon) {
          step.icon = addIcon(step.icon);
        }
      }
    }
  }

  if ((scenes || []).some((s) => s.template === 'body')) {
    addIcon('body');
  }
  if (Object.keys(used).length === 0) {
    addIcon('spark');
  }
  return used;
}
