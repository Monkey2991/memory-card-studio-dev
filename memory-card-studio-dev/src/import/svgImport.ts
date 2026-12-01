/**
 * Importazione di file SVG personalizzati (modulo puro, senza DOM e senza dipendenze).
 *
 * Il file viene letto con un piccolo analizzatore XML scritto qui (niente `DOMParser`, niente
 * entità esterne, niente scripting) e ridotto a UN SOLO percorso riempito, nel formato degli
 * elementi icona (`d`, `vbW`, `vbH`, `fillRule`). Dell'SVG originale non resta nulla: l'output
 * contiene solo numeri e comandi di percorso, quindi è sicuro da inserire nell'interfaccia.
 *
 * Convertito davvero: path, rect (anche con angoli arrotondati), circle, ellipse, polygon,
 * polyline, gruppi (g, a) e le trasformazioni translate/scale/rotate/skewX/skewY/matrix.
 * NON convertito (segnalato con un avviso, mai dichiarato compatibile): tratti (stroke),
 * gradienti e pattern (il riempimento diventa pieno), testo, immagini, `use`, CSS (<style>),
 * clip-path, maschere, filtri, opacità, colori (la stampa usa il colore dell'elemento).
 * Rifiutato per sicurezza: script, foreignObject, gestori di eventi (onload=…), riferimenti
 * esterni, DOCTYPE con sottoinsieme interno o ENTITY.
 */
import type { FillRule, IconElement } from '../domain/types.ts';
import { iconElement } from '../domain/defaults.ts';
import { parsePath } from '../geometry/flatten.ts';
import { IDENTITY, multiply, rotation, scaling, translation, type Matrix } from '../geometry/matrix.ts';

export const SVG_LIMITS = {
  maxBytes: 2_000_000,
  maxElements: 5_000,
  maxDepth: 32,
  maxPathChars: 500_000,
  maxSegments: 200_000,
  maxCoordinate: 1_000_000,
} as const;

/** Lato lungo dell'icona normalizzata (come le icone della libreria: viewBox 256). */
export const NORMALIZED_SIZE = 256;

export type SvgImportErrorCode =
  | 'non-testo'
  | 'vuoto'
  | 'troppo-grande'
  | 'non-xml'
  | 'non-svg'
  | 'non-sicuro'
  | 'troppi-elementi'
  | 'troppo-annidato'
  | 'solo-tratti'
  | 'nessuna-geometria'
  | 'geometria-nulla';

export type SvgWarningCode =
  | 'elemento-non-supportato'
  | 'tratto-ignorato'
  | 'solo-tratto'
  | 'gradiente-ignorato'
  | 'css-non-supportato'
  | 'effetto-ignorato'
  | 'trasformazione-non-valida'
  | 'percorso-non-valido'
  | 'misura-non-supportata'
  | 'elemento-invisibile'
  | 'regole-di-riempimento-miste'
  | 'forme-sovrapposte'
  | 'svg-annidato';

export interface SvgWarning {
  code: SvgWarningCode;
  message: string;
}

/** Campi dell'elemento icona: `d` in un viewBox 0 0 vbW vbH. */
export interface SvgIcon {
  d: string;
  vbW: number;
  vbH: number;
  fillRule: FillRule;
}

export type SvgImportResult =
  | {
      ok: true;
      icon: SvgIcon;
      warnings: SvgWarning[];
      stats: { elements: number; shapes: number; segments: number };
    }
  | { ok: false; error: { code: SvgImportErrorCode; message: string }; warnings: SvgWarning[] };

class ImportError extends Error {
  readonly code: SvgImportErrorCode;
  constructor(code: SvgImportErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// ---------------------------------------------------------------------------------------------
// Lettura XML

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][A-Za-z0-9]*);/g, (_m, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) throw new ImportError('non-xml', 'Riferimento a carattere non valido.');
      return String.fromCodePoint(code);
    }
    const repl = ENTITIES[body];
    if (repl === undefined) throw new ImportError('non-xml', `Entità non definita: &${body};`);
    return repl;
  });
}

const isNameChar = (c: string): boolean => /[^\s=/<>"']/.test(c);

/** Toglie il prefisso di namespace dai nomi di elemento (`svg:path` → `path`). */
function localTag(name: string): string {
  const i = name.indexOf(':');
  return (i >= 0 ? name.slice(i + 1) : name).toLowerCase();
}

function parseXml(text: string): XmlNode {
  let i = 0;
  const n = text.length;
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  let elements = 0;

  const fail = (message: string): never => {
    throw new ImportError('non-xml', message);
  };

  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      if (text.slice(i).trim() !== '' && stack.length === 0) fail('Testo fuori dall’elemento radice.');
      break;
    }
    if (text.slice(i, lt).trim() !== '' && stack.length === 0) fail('Testo fuori dall’elemento radice.');
    i = lt;

    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end < 0) fail('Commento non chiuso.');
      i = end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      if (end < 0) fail('Sezione CDATA non chiusa.');
      i = end + 3;
      continue;
    }
    if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end < 0) fail('Istruzione non chiusa.');
      i = end + 2;
      continue;
    }
    if (text.startsWith('<!', i)) {
      // DOCTYPE semplice (senza sottoinsieme interno: già escluso dal controllo di sicurezza).
      const end = text.indexOf('>', i + 2);
      if (end < 0) fail('Dichiarazione non chiusa.');
      i = end + 1;
      continue;
    }
    if (text.startsWith('</', i)) {
      const end = text.indexOf('>', i + 2);
      if (end < 0) fail('Tag di chiusura non terminato.');
      const name = localTag(text.slice(i + 2, end).trim());
      const open = stack.pop();
      if (!open || open.name !== name) fail(`Tag di chiusura </${name}> inatteso.`);
      i = end + 1;
      continue;
    }

    // Tag di apertura.
    i++;
    let start = i;
    while (i < n && isNameChar(text[i]!)) i++;
    const name = localTag(text.slice(start, i));
    if (!name) fail('Nome di elemento mancante.');
    const attrs: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      while (i < n && /\s/.test(text[i]!)) i++;
      if (i >= n) fail('Tag non chiuso.');
      if (text[i] === '/') {
        if (text[i + 1] !== '>') fail('Carattere "/" inatteso nel tag.');
        selfClosing = true;
        i += 2;
        break;
      }
      if (text[i] === '>') {
        i++;
        break;
      }
      start = i;
      while (i < n && isNameChar(text[i]!)) i++;
      const attr = text.slice(start, i).toLowerCase();
      if (!attr) fail('Attributo non valido.');
      while (i < n && /\s/.test(text[i]!)) i++;
      if (text[i] !== '=') fail(`L’attributo "${attr}" non ha un valore.`);
      i++;
      while (i < n && /\s/.test(text[i]!)) i++;
      const quote = text[i];
      if (quote !== '"' && quote !== "'") fail(`Il valore di "${attr}" non è tra virgolette.`);
      const close = text.indexOf(quote!, i + 1);
      if (close < 0) fail(`Il valore di "${attr}" non è chiuso.`);
      const raw = text.slice(i + 1, close);
      if (raw.includes('<')) fail(`Il valore di "${attr}" contiene "<".`);
      const key = attr === 'xlink:href' ? 'href' : attr;
      if (key in attrs) fail(`Attributo "${attr}" ripetuto.`);
      attrs[key] = decodeEntities(raw);
      i = close + 1;
    }

    elements++;
    if (elements > SVG_LIMITS.maxElements) throw new ImportError('troppi-elementi', `Il file ha più di ${SVG_LIMITS.maxElements} elementi.`);
    const node: XmlNode = { name, attrs, children: [] };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (root) fail('Più di un elemento radice.');
    else root = node;
    if (!selfClosing) {
      stack.push(node);
      if (stack.length > SVG_LIMITS.maxDepth) throw new ImportError('troppo-annidato', `Elementi annidati oltre ${SVG_LIMITS.maxDepth} livelli.`);
    }
  }
  if (stack.length > 0) fail(`Elemento <${stack[stack.length - 1]!.name}> non chiuso.`);
  if (!root) fail('Nessun elemento trovato.');
  return root as XmlNode;
}

// ---------------------------------------------------------------------------------------------
// Sicurezza

const UNSAFE_TAGS = new Set(['script', 'foreignobject', 'iframe', 'embed', 'object', 'applet', 'handler', 'listener']);
const EXTERNAL_URL = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/** Controlli sul testo grezzo, prima di qualsiasi lettura. */
function checkRawText(text: string): void {
  if (/<!ENTITY/i.test(text)) throw new ImportError('non-sicuro', 'Il file definisce entità XML (<!ENTITY): non è consentito.');
  const doctype = /<!DOCTYPE[^>]*\[/i.exec(text);
  if (doctype) throw new ImportError('non-sicuro', 'Il file ha un DOCTYPE con definizioni interne: non è consentito.');
  if (/javascript\s*:|vbscript\s*:/i.test(text)) throw new ImportError('non-sicuro', 'Il file contiene collegamenti a script.');
}

function checkNodeSafety(node: XmlNode): void {
  if (UNSAFE_TAGS.has(node.name)) {
    throw new ImportError('non-sicuro', `Il file contiene un elemento <${node.name}>: non è consentito.`);
  }
  for (const [attr, value] of Object.entries(node.attrs)) {
    if (/^on[a-z]/.test(attr)) throw new ImportError('non-sicuro', `Il file contiene un gestore di eventi (${attr}): non è consentito.`);
    if (attr === 'href' && EXTERNAL_URL.test(value) && !/^\s*data:/i.test(value)) {
      throw new ImportError('non-sicuro', 'Il file fa riferimento a risorse esterne: non è consentito.');
    }
    if (/url\(\s*['"]?\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value) && !/url\(\s*['"]?\s*data:/i.test(value)) {
      throw new ImportError('non-sicuro', 'Il file fa riferimento a risorse esterne: non è consentito.');
    }
  }
  for (const child of node.children) checkNodeSafety(child);
}

// ---------------------------------------------------------------------------------------------
// Misure, stili, trasformazioni

const UNIT_TO_PX: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };

/** Numero con unità assoluta → px. `null` se mancante o non supportato (%, em, …). */
function parseLength(value: string | undefined, fallback: number | null): number | null {
  if (value === undefined) return fallback;
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*(px|pt|pc|mm|cm|in)?\s*$/.exec(value);
  if (!m) return null;
  const v = parseFloat(m[1]!) * UNIT_TO_PX[m[2] ?? '']!;
  return Number.isFinite(v) ? v : null;
}

function parseStyle(style: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!style) return out;
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i > 0) out[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).trim();
  }
  return out;
}

/** Valore di una proprietà di presentazione: lo `style` ha la precedenza sull'attributo. */
const prop = (node: XmlNode, style: Record<string, string>, name: string): string | undefined =>
  style[name] ?? node.attrs[name];

const skewX = (deg: number): Matrix => [1, 0, Math.tan((deg * Math.PI) / 180), 1, 0, 0];
const skewY = (deg: number): Matrix => [1, Math.tan((deg * Math.PI) / 180), 0, 1, 0, 0];

/** Legge `transform="…"`. `null` se non valido. L'ordine è quello SVG (la prima funzione è la più esterna). */
export function parseTransform(value: string | undefined): Matrix | null {
  if (value === undefined || value.trim() === '') return IDENTITY;
  let m: Matrix = IDENTITY;
  const re = /\s*,?\s*([A-Za-z]+)\s*\(([^)]*)\)/y;
  let pos = 0;
  while (pos < value.length) {
    re.lastIndex = pos;
    const match = re.exec(value);
    if (!match) return value.slice(pos).trim() === '' || /^[\s,]*$/.test(value.slice(pos)) ? m : null;
    pos = re.lastIndex;
    const args = match[2]!.trim() === '' ? [] : match[2]!.trim().split(/[\s,]+/).map(Number);
    if (args.some((a) => !Number.isFinite(a))) return null;
    let t: Matrix;
    switch (match[1]) {
      case 'matrix':
        if (args.length !== 6) return null;
        t = args as Matrix;
        break;
      case 'translate':
        if (args.length < 1 || args.length > 2) return null;
        t = translation(args[0]!, args[1] ?? 0);
        break;
      case 'scale':
        if (args.length < 1 || args.length > 2) return null;
        t = scaling(args[0]!, args[1] ?? args[0]!);
        break;
      case 'rotate':
        if (args.length !== 1 && args.length !== 3) return null;
        t =
          args.length === 1
            ? rotation(args[0]!)
            : multiply(multiply(translation(args[1]!, args[2]!), rotation(args[0]!)), translation(-args[1]!, -args[2]!));
        break;
      case 'skewX':
        if (args.length !== 1) return null;
        t = skewX(args[0]!);
        break;
      case 'skewY':
        if (args.length !== 1) return null;
        t = skewY(args[0]!);
        break;
      default:
        return null;
    }
    m = multiply(m, t);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Forme → percorsi

const f = (v: number): string => String(+v.toFixed(4));

function rectPath(node: XmlNode): string | null {
  const x = parseLength(node.attrs['x'], 0);
  const y = parseLength(node.attrs['y'], 0);
  const w = parseLength(node.attrs['width'], null);
  const h = parseLength(node.attrs['height'], null);
  if (x === null || y === null || w === null || h === null) return null;
  if (w <= 0 || h <= 0) return '';
  let rx = parseLength(node.attrs['rx'], null);
  let ry = parseLength(node.attrs['ry'], null);
  if (node.attrs['rx'] !== undefined && rx === null) return null;
  if (node.attrs['ry'] !== undefined && ry === null) return null;
  if (rx === null && ry !== null) rx = ry;
  if (ry === null && rx !== null) ry = rx;
  rx = Math.min(Math.max(rx ?? 0, 0), w / 2);
  ry = Math.min(Math.max(ry ?? 0, 0), h / 2);
  if (rx === 0 || ry === 0) return `M${f(x)} ${f(y)}H${f(x + w)}V${f(y + h)}H${f(x)}Z`;
  return (
    `M${f(x + rx)} ${f(y)}H${f(x + w - rx)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + w)} ${f(y + ry)}` +
    `V${f(y + h - ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + w - rx)} ${f(y + h)}` +
    `H${f(x + rx)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x)} ${f(y + h - ry)}` +
    `V${f(y + ry)}A${f(rx)} ${f(ry)} 0 0 1 ${f(x + rx)} ${f(y)}Z`
  );
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
}

function pointsPath(value: string | undefined): string | null {
  if (value === undefined) return null;
  const nums = value.trim() === '' ? [] : value.trim().split(/[\s,]+/).map(Number);
  if (nums.some((v) => !Number.isFinite(v)) || nums.length % 2 !== 0) return null;
  if (nums.length < 6) return '';
  let d = '';
  for (let i = 0; i < nums.length; i += 2) d += `${i === 0 ? 'M' : 'L'}${f(nums[i]!)} ${f(nums[i + 1]!)}`;
  return `${d}Z`;
}

/** `d` dell'elemento; `''` = geometria vuota (da ignorare), `null` = attributi non validi. */
function shapeToPath(node: XmlNode): string | null {
  switch (node.name) {
    case 'path': {
      const d = node.attrs['d'];
      if (d === undefined) return '';
      if (d.length > SVG_LIMITS.maxPathChars) throw new ImportError('troppo-grande', 'Un percorso supera la lunghezza massima consentita.');
      return d;
    }
    case 'rect':
      return rectPath(node);
    case 'circle': {
      const cx = parseLength(node.attrs['cx'], 0);
      const cy = parseLength(node.attrs['cy'], 0);
      const r = parseLength(node.attrs['r'], null);
      if (cx === null || cy === null || r === null) return null;
      return r <= 0 ? '' : ellipsePath(cx, cy, r, r);
    }
    case 'ellipse': {
      const cx = parseLength(node.attrs['cx'], 0);
      const cy = parseLength(node.attrs['cy'], 0);
      const rx = parseLength(node.attrs['rx'], null);
      const ry = parseLength(node.attrs['ry'], null);
      if (cx === null || cy === null || rx === null || ry === null) return null;
      return rx <= 0 || ry <= 0 ? '' : ellipsePath(cx, cy, rx, ry);
    }
    case 'polygon':
    case 'polyline':
      return pointsPath(node.attrs['points']);
    default:
      return '';
  }
}

// ---------------------------------------------------------------------------------------------
// Percorso trasformato

type Seg = ReturnType<typeof parsePath>[number];

interface Shape {
  segs: Seg[];
  fillRule: FillRule;
  bounds: [number, number, number, number];
}

const MAX = SVG_LIMITS.maxCoordinate;

function transformSegments(segs: Seg[], m: Matrix): Seg[] | null {
  const tp = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const ok = (...v: number[]) => v.every((c) => Number.isFinite(c) && Math.abs(c) <= MAX);
  const out: Seg[] = [];
  for (const s of segs) {
    if (s.cmd === 'Z') {
      out.push(s);
    } else if (s.cmd === 'M' || s.cmd === 'L') {
      const [x, y] = tp(s.x, s.y);
      if (!ok(x, y)) return null;
      out.push({ cmd: s.cmd, x, y });
    } else if (s.cmd === 'Q') {
      const [x1, y1] = tp(s.x1, s.y1);
      const [x, y] = tp(s.x, s.y);
      if (!ok(x1, y1, x, y)) return null;
      out.push({ cmd: 'Q', x1, y1, x, y });
    } else if (s.cmd === 'C') {
      const [x1, y1] = tp(s.x1, s.y1);
      const [x2, y2] = tp(s.x2, s.y2);
      const [x, y] = tp(s.x, s.y);
      if (!ok(x1, y1, x2, y2, x, y)) return null;
      out.push({ cmd: 'C', x1, y1, x2, y2, x, y });
    }
  }
  return out;
}

/** Riquadro di ingombro: i punti delle curve sono campionati. */
function boundsOfSegments(segs: Seg[]): [number, number, number, number] | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const s of segs) {
    if (s.cmd === 'M') {
      cx = sx = s.x;
      cy = sy = s.y;
      add(cx, cy);
    } else if (s.cmd === 'L') {
      cx = s.x;
      cy = s.y;
      add(cx, cy);
    } else if (s.cmd === 'Q') {
      for (let k = 1; k <= 12; k++) {
        const t = k / 12;
        const u = 1 - t;
        add(u * u * cx + 2 * u * t * s.x1 + t * t * s.x, u * u * cy + 2 * u * t * s.y1 + t * t * s.y);
      }
      cx = s.x;
      cy = s.y;
    } else if (s.cmd === 'C') {
      for (let k = 1; k <= 16; k++) {
        const t = k / 16;
        const u = 1 - t;
        add(
          u * u * u * cx + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t * t * t * s.x,
          u * u * u * cy + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t * t * t * s.y,
        );
      }
      cx = s.x;
      cy = s.y;
    } else {
      cx = sx;
      cy = sy;
    }
  }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}

// ---------------------------------------------------------------------------------------------
// Visita dell'albero

const CONTAINERS = new Set(['g', 'a']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline']);
/** Elementi il cui contenuto non è geometria da stampare: ignorati senza avvisi. */
const SILENT_SKIP = new Set(['defs', 'title', 'desc', 'metadata', 'symbol', 'clippath', 'mask', 'marker', 'pattern', 'lineargradient', 'radialgradient', 'filter', 'namedview', 'view']);
/** Elementi che l'utente si aspetta di vedere ma che non vengono convertiti. */
const UNSUPPORTED = new Set(['text', 'tspan', 'textpath', 'image', 'use', 'line', 'switch', 'video', 'audio', 'canvas']);

interface Ctx {
  matrix: Matrix;
  fill: string;
  fillRule: FillRule;
  stroke: string;
  warnings: SvgWarning[];
  warned: Set<string>;
  shapes: Shape[];
  /** Contatori condivisi da tutti i livelli (i contesti dei gruppi sono copie). */
  state: { segmentCount: number; strokeOnly: number };
}

function warn(ctx: Ctx, code: SvgWarningCode, message: string, once = true): void {
  const key = once ? `${code}:${message}` : `${code}:${message}:${ctx.warnings.length}`;
  if (ctx.warned.has(key)) return;
  ctx.warned.add(key);
  ctx.warnings.push({ code, message });
}

function visit(node: XmlNode, parent: Ctx, depth: number): void {
  const style = parseStyle(node.attrs['style']);

  if (prop(node, style, 'display')?.trim() === 'none') return;

  if (node.name === 'style') {
    warn(parent, 'css-non-supportato', 'Il file contiene fogli di stile (<style>): le classi CSS non vengono applicate.');
    return;
  }
  if (SILENT_SKIP.has(node.name)) return;
  if (node.name === 'svg' && depth > 0) {
    warn(parent, 'svg-annidato', 'Gli elementi <svg> annidati non vengono convertiti.');
    return;
  }
  if (UNSUPPORTED.has(node.name)) {
    const what: Record<string, string> = {
      text: 'testo', tspan: 'testo', textpath: 'testo', image: 'immagini', use: 'elementi <use> (riuso di forme)',
      line: 'linee (solo tratto)', switch: 'elementi <switch>', video: 'video', audio: 'audio', canvas: 'canvas',
    };
    warn(parent, 'elemento-non-supportato', `Non convertiti: ${what[node.name]}. Trasforma il testo in tracciati e le linee in forme riempite prima di caricare il file.`);
    return;
  }

  const ctx: Ctx = { ...parent };
  const own = parseTransform(node.attrs['transform']);
  if (own === null) {
    warn(parent, 'trasformazione-non-valida', `Trasformazione non valida su <${node.name}>: l’elemento è stato ignorato.`, false);
    return;
  }
  ctx.matrix = multiply(parent.matrix, own);

  const fill = prop(node, style, 'fill');
  if (fill !== undefined) ctx.fill = fill.trim();
  const rule = prop(node, style, 'fill-rule');
  if (rule !== undefined) ctx.fillRule = rule.trim() === 'evenodd' ? 'evenodd' : 'nonzero';
  const stroke = prop(node, style, 'stroke');
  if (stroke !== undefined) ctx.stroke = stroke.trim();

  if (CONTAINERS.has(node.name) || node.name === 'svg') {
    for (const child of node.children) visit(child, ctx, depth + 1);
    return;
  }

  if (!SHAPES.has(node.name)) {
    warn(parent, 'elemento-non-supportato', `Elemento <${node.name}> non riconosciuto: ignorato.`);
    return;
  }

  // Forme: riempimento visibile?
  const invisible =
    prop(node, style, 'visibility')?.trim() === 'hidden' ||
    Number(prop(node, style, 'opacity') ?? 1) === 0 ||
    Number(prop(node, style, 'fill-opacity') ?? 1) === 0;
  if (invisible) {
    warn(parent, 'elemento-invisibile', 'Elementi invisibili (nascosti o con opacità 0) sono stati ignorati.');
    return;
  }
  if (ctx.fill === 'none' || ctx.fill === 'transparent') {
    if (ctx.stroke !== 'none' && ctx.stroke !== '') parent.state.strokeOnly++;
    return;
  }
  if (/^url\(/i.test(ctx.fill)) {
    warn(parent, 'gradiente-ignorato', 'Gradienti e pattern non sono convertibili: la forma è stata importata con riempimento pieno.');
  }
  if (ctx.stroke !== 'none' && ctx.stroke !== '') {
    warn(parent, 'tratto-ignorato', 'Il contorno (stroke) delle forme non viene convertito: viene usato solo il riempimento.');
  }
  if (node.attrs['clip-path'] || node.attrs['mask'] || node.attrs['filter'] || style['clip-path'] || style['mask'] || style['filter']) {
    warn(parent, 'effetto-ignorato', 'Maschere, ritagli e filtri non vengono applicati.');
  }

  let d: string | null;
  try {
    d = shapeToPath(node);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    d = null;
  }
  if (d === '') return;
  if (d === null) {
    warn(parent, 'misura-non-supportata', `Un elemento <${node.name}> ha misure non valide o non supportate (percentuali, em…): ignorato.`, false);
    return;
  }
  let segs: Seg[];
  try {
    segs = parsePath(d);
  } catch {
    warn(parent, 'percorso-non-valido', `Un percorso non è valido ed è stato ignorato (<${node.name}>).`, false);
    return;
  }
  const moved = transformSegments(segs, ctx.matrix);
  if (!moved) {
    warn(parent, 'percorso-non-valido', 'Un percorso ha coordinate non valide o troppo grandi ed è stato ignorato.', false);
    return;
  }
  const bounds = boundsOfSegments(moved);
  if (!bounds) return;
  parent.state.segmentCount += moved.length;
  if (parent.state.segmentCount > SVG_LIMITS.maxSegments) {
    throw new ImportError('troppo-grande', `Il disegno supera ${SVG_LIMITS.maxSegments} segmenti.`);
  }
  parent.shapes.push({ segs: moved, fillRule: ctx.fillRule, bounds });
}

// ---------------------------------------------------------------------------------------------
// Costruzione del risultato

const r3 = (v: number): number => +v.toFixed(3);

function emit(segs: Seg[], minX: number, minY: number, scale: number): string {
  const p = (x: number, y: number) => `${r3((x - minX) * scale)},${r3((y - minY) * scale)}`;
  let d = '';
  for (const s of segs) {
    if (s.cmd === 'Z') d += 'Z';
    else if (s.cmd === 'M' || s.cmd === 'L') d += `${s.cmd}${p(s.x, s.y)}`;
    else if (s.cmd === 'Q') d += `Q${p(s.x1, s.y1)} ${p(s.x, s.y)}`;
    else if (s.cmd === 'C') d += `C${p(s.x1, s.y1)} ${p(s.x2, s.y2)} ${p(s.x, s.y)}`;
  }
  return d;
}

const area = (b: [number, number, number, number]): number => (b[2] - b[0]) * (b[3] - b[1]);
const contains = (a: [number, number, number, number], b: [number, number, number, number]): boolean =>
  a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const overlaps = (a: [number, number, number, number], b: [number, number, number, number]): boolean =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * Importa un SVG. Non lancia mai eccezioni: restituisce `{ ok: false, error }` per i file
 * non validi o non sicuri e `{ ok: true, icon, warnings }` quando c'è geometria utilizzabile.
 */
export function importSvg(input: unknown): SvgImportResult {
  const warnings: SvgWarning[] = [];
  try {
    if (typeof input !== 'string') throw new ImportError('non-testo', 'Il contenuto del file non è testo.');
    let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
    if (text.trim() === '') throw new ImportError('vuoto', 'Il file è vuoto.');
    if (new TextEncoder().encode(text).length > SVG_LIMITS.maxBytes) {
      throw new ImportError('troppo-grande', `Il file supera ${SVG_LIMITS.maxBytes / 1_000_000} MB.`);
    }
    if (text.includes('\u0000')) throw new ImportError('non-xml', 'Il file contiene caratteri non validi (non è un SVG di testo).');
    text = text.trim();
    checkRawText(text);

    const root = parseXml(text);
    if (root.name !== 'svg') throw new ImportError('non-svg', 'Il file non è un SVG (elemento radice diverso da <svg>).');
    checkNodeSafety(root);

    const ctx: Ctx = {
      matrix: IDENTITY, fill: '#000000', fillRule: 'nonzero', stroke: 'none',
      warnings, warned: new Set(), shapes: [], state: { segmentCount: 0, strokeOnly: 0 },
    };
    visit(root, ctx, 0);

    if (ctx.shapes.length === 0) {
      if (ctx.state.strokeOnly > 0) {
        throw new ImportError('solo-tratti', 'Il disegno è fatto solo di linee (stroke): per la stampa servono forme riempite. In Inkscape/Illustrator usa "Da tratto a tracciato".');
      }
      throw new ImportError('nessuna-geometria', 'Nel file non c’è nessuna forma riempita utilizzabile.');
    }
    const strokeOnly = ctx.state.strokeOnly;
    if (strokeOnly > 0) {
      warn(ctx, 'solo-tratto', `${strokeOnly} element${strokeOnly === 1 ? 'o' : 'i'} con solo contorno (senza riempimento) non ${strokeOnly === 1 ? 'è stato convertito' : 'sono stati convertiti'}.`);
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of ctx.shapes) {
      minX = Math.min(minX, s.bounds[0]);
      minY = Math.min(minY, s.bounds[1]);
      maxX = Math.max(maxX, s.bounds[2]);
      maxY = Math.max(maxY, s.bounds[3]);
    }
    const w = maxX - minX;
    const h = maxY - minY;
    const longSide = Math.max(w, h);
    if (!(longSide > 1e-9) || Math.min(w, h) < longSide * 1e-6) {
      throw new ImportError('geometria-nulla', 'Il disegno ha larghezza o altezza nulla.');
    }
    const scale = NORMALIZED_SIZE / longSide;

    // Una sola regola di riempimento per tutta l'icona: vale quella della forma più grande.
    const rules = new Set(ctx.shapes.map((s) => s.fillRule));
    let fillRule: FillRule = 'nonzero';
    if (rules.size === 1) fillRule = ctx.shapes[0]!.fillRule;
    else {
      const biggest = ctx.shapes.reduce((a, b) => (area(b.bounds) > area(a.bounds) ? b : a));
      fillRule = biggest.fillRule;
      warn(ctx, 'regole-di-riempimento-miste', 'Il file usa regole di riempimento diverse (nonzero/evenodd): è stata applicata quella della forma più grande, i fori potrebbero differire.');
    }
    // Forme che si sovrappongono solo in parte: con un unico percorso la sovrapposizione può diventare un foro.
    outer: for (let i = 0; i < ctx.shapes.length; i++) {
      for (let j = i + 1; j < ctx.shapes.length; j++) {
        const a = ctx.shapes[i]!.bounds;
        const b = ctx.shapes[j]!.bounds;
        if (overlaps(a, b) && !contains(a, b) && !contains(b, a)) {
          warn(ctx, 'forme-sovrapposte', 'Alcune forme si sovrappongono: dato che tutto diventa un unico percorso, la zona di sovrapposizione potrebbe risultare vuota. Unisci le forme nel programma di grafica prima di caricarle.');
          break outer;
        }
      }
    }

    const d = ctx.shapes.map((s) => emit(s.segs, minX, minY, scale)).join('');
    return {
      ok: true,
      icon: { d, vbW: r3(w * scale), vbH: r3(h * scale), fillRule },
      warnings,
      stats: { elements: countNodes(root), shapes: ctx.shapes.length, segments: ctx.state.segmentCount },
    };
  } catch (e) {
    if (e instanceof ImportError) return { ok: false, error: { code: e.code, message: e.message }, warnings };
    return { ok: false, error: { code: 'non-xml', message: 'Il file non può essere letto come SVG.' }, warnings };
  }
}

function countNodes(node: XmlNode): number {
  return 1 + node.children.reduce((s, c) => s + countNodes(c), 0);
}

// ---------------------------------------------------------------------------------------------
// Utilità per l'interfaccia

/**
 * SVG di anteprima, costruito solo da numeri e comandi del percorso (nessun testo del file
 * originale): sicuro da inserire nella pagina. Il colore è accettato solo come #rgb / #rrggbb.
 */
export function iconToSvg(icon: SvgIcon, color = '#000000'): string {
  const fillColor = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color) ? color : '#000000';
  const rule = icon.fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
  const d = icon.d.replace(/[^MLCQZ0-9.,\-\s]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${r3(icon.vbW)} ${r3(icon.vbH)}"><path d="${d}" fill="${fillColor}" fill-rule="${rule}"/></svg>`;
}

/** Elemento icona pronto da inserire nel progetto, con il lato lungo di `size` mm. */
export function svgIconToElement(
  icon: SvgIcon,
  name: string,
  x: number,
  y: number,
  size: number,
  color: string,
): IconElement {
  const longSide = Math.max(icon.vbW, icon.vbH);
  return iconElement('', x, y, size, color, {
    name: name.slice(0, 40) || 'SVG personalizzato',
    iconKey: undefined,
    d: icon.d,
    vbW: icon.vbW,
    vbH: icon.vbH,
    fillRule: icon.fillRule,
    width: (size * icon.vbW) / longSide,
    height: (size * icon.vbH) / longSide,
  });
}
