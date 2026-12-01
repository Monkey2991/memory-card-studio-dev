#!/usr/bin/env node
/**
 * Estrae i dati dell'app (icone, categorie, template) dalla build originale e genera
 * i file TypeScript in src/domain/. Serve a evitare errori di trascrizione.
 *
 * Uso:
 *   node scripts/extract-from-bundle.mjs <bundle-formattato.js>
 *
 * `bundle-formattato.js` è `assets/index-*.js` della build originale passato da
 * `prettier --parser babel --print-width 120`. I numeri di riga sono quelli del bundle
 * index-DEoTsU8L.js; se si usa un altro bundle vanno rivisti.
 *
 * Il risultato è già versionato in src/domain/: lo script serve solo come provenienza.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src) {
  console.error('Uso: node scripts/extract-from-bundle.mjs <bundle-formattato.js>');
  process.exit(1);
}
const lines = fs.readFileSync(src, 'utf8').split('\n');
const L = (from, to) => lines.slice(from - 1, to); // intervallo inclusivo, 1-based
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (rel, text) => {
  fs.writeFileSync(path.join(root, rel), text);
  console.log('scritto', rel);
};

const HEADER = `// GENERATO da scripts/extract-from-bundle.mjs dal bundle originale. Non modificare a mano
// senza aggiornare anche lo script (o eliminarlo, se i dati diventano la fonte di verità).
`;

/* ---------------- Icone (righe 21878-21939) ---------------- */
{
  const jsonLine = lines[21878 - 1]; // riga con il JSON dentro i backtick
  const json = jsonLine.trim().replace(/^`/, '').replace(/`,?$/, '');
  const fromJson = JSON.parse(json);

  // blocco: v_, y_, b_ (righe 21880-21939); `__` è l'array JSON
  const block = L(21880, 21939).join('\n').replace(/,\s*$/, '');
  const code = `var __ = ${JSON.stringify(fromJson)}; var ${block};\nb_;`;
  const icons = vm.runInNewContext(code);
  if (icons.length !== 74) throw new Error(`Attese 74 icone, trovate ${icons.length}`);

  const groups = L(21940, 21950)
    .map((l) => l.match(/id: `([a-z]+)`, label: `([^`]+)`/))
    .filter(Boolean)
    .map((m) => ({ id: m[1], label: m[2] }));
  if (groups.length !== 9) throw new Error(`Attesi 9 gruppi, trovati ${groups.length}`);

  const ts = `${HEADER}import type { IconInfo } from './types.ts';

export const ICON_GROUPS: { id: string; label: string }[] = ${JSON.stringify(groups, null, 2)};

export const ICONS: IconInfo[] = ${JSON.stringify(icons, null, 2)};
`;
  out('src/domain/icons.data.ts', ts);
}

/* ---------------- Categorie (righe 33114-33178) ---------------- */
{
  const text = L(33115, 33177).join('\n').replace(/`/g, '"');
  const code = `[${text}]`;
  const cats = vm.runInNewContext(code);
  if (cats.length !== 7) throw new Error(`Attese 7 categorie, trovate ${cats.length}`);
  out(
    'src/domain/categories.data.ts',
    `${HEADER}import type { CategoryInfo } from './types.ts';

export const CATEGORIES: CategoryInfo[] = ${JSON.stringify(cats, null, 2)};
`,
  );
}

/* ---------------- Template (righe 33277-33619) ---------------- */
{
  let body = L(33278, 33618).join('\n');
  const rename = {
    _v: 'createDesign',
    dv: 'cardDefaults',
    pv: 'textElement',
    mv: 'iconElement',
    gv: 'decoration',
    hv: 'imageElement',
    vv: 'INK',
    yv: 'GOLD',
    bv: 'CORAL',
    xv: 'SKY',
    Sv: 'SAGE',
    Cv: 'ROSE',
    wv: 'SUN',
  };
  for (const [from, to] of Object.entries(rename)) {
    body = body.replace(new RegExp(`(?<![\\w$.])${from.replace('$', '\\$')}(?![\\w$])`, 'g'), to);
  }
  body = body.replace(/!0/g, 'true').replace(/!1/g, 'false');
  // le stringhe a backtick diventano apici: i template non usano interpolazioni
  if (/\$\{/.test(body)) throw new Error('Interpolazione inattesa nei template');
  body = body.replace(/`((?:[^`\\]|\\.)*)`/g, (_, s) => JSON.stringify(s));

  const ts = `${HEADER}import {
  cardDefaults,
  createDesign,
  decoration,
  iconElement,
  imageElement,
  textElement,
} from './defaults.ts';
import type { TemplateDef } from './types.ts';

// Palette dei template.
const INK = '#3B2A24';
const GOLD = '#C78F56';
const CORAL = '#E06D53';
const SKY = '#6FA8C9';
const SAGE = '#5E8F80';
const ROSE = '#D9668F';
const SUN = '#D4A44C';

export const TEMPLATES: TemplateDef[] = [
${body}
];
`;
  out('src/domain/templates.ts', ts);
}
