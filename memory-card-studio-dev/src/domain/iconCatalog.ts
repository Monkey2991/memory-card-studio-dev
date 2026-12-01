/**
 * Catalogo delle icone: categorie, parole chiave italiane, ricerca testuale e filtri.
 *
 * Non sostituisce `icons.ts` (che resta la fonte dei dati e delle chiavi stabili usate dai
 * progetti salvati): vi aggiunge sopra un livello di metadati. Le icone della libreria hanno un
 * gruppo (`group`) solo; nel catalogo possono stare in più categorie ("orsetto" è sia negli
 * orsetti sia nei giochi e tra gli oggetti per neonati). Tutto è puro e senza dipendenze.
 *
 * Il catalogo è immutabile: `withCustomIcons` ne restituisce uno nuovo.
 */
import type { IconElement, IconInfo } from './types.ts';
import { iconElement } from './defaults.ts';
import { ICONS } from './icons.ts';
import { svgIconToElement, type SvgIcon } from '../import/svgImport.ts';

export interface IconCategory {
  id: string;
  label: string;
}

/** Categorie mostrate nell'interfaccia, nell'ordine di visualizzazione. */
export const ICON_CATEGORIES: readonly IconCategory[] = [
  { id: 'animali', label: 'Animali' },
  { id: 'orsetti', label: 'Orsetti' },
  { id: 'stelle', label: 'Stelle' },
  { id: 'lune', label: 'Lune' },
  { id: 'giochi', label: 'Giochi' },
  { id: 'simboli', label: 'Simboli' },
  { id: 'casa-famiglia', label: 'Casa e famiglia' },
  { id: 'neonati', label: 'Oggetti per neonati' },
  { id: 'decorazioni', label: 'Elementi decorativi' },
  { id: 'cuori', label: 'Cuori' },
  { id: 'natura', label: 'Natura' },
  { id: 'matrimonio', label: 'Matrimonio' },
  { id: 'eventi', label: 'Eventi e feste' },
  { id: 'personalizzate', label: 'Le mie icone (SVG)' },
];

export const CUSTOM_CATEGORY = 'personalizzate';

/** Metadati di ricerca per le icone della libreria, per chiave. */
interface IconMeta {
  categories: string[];
  keywords: string[];
}

const m = (categories: string[], keywords: string[]): IconMeta => ({ categories, keywords });

export const ICON_META: Readonly<Record<string, IconMeta>> = {
  orsetto: m(['orsetti', 'giochi', 'neonati'], ['orso', 'teddy', 'peluche', 'bambino', 'giocattolo']),
  anelli: m(['matrimonio', 'simboli'], ['fedi', 'fede', 'anello', 'nozze', 'sposi', 'fidanzamento']),
  piedini: m(['neonati'], ['piedi', 'piedino', 'bebe', 'neonato', 'impronta', 'nascita']),
  'cuori-doppi': m(['cuori', 'matrimonio'], ['amore', 'coppia', 'due cuori', 'intrecciati']),
  heart: m(['cuori', 'simboli'], ['amore', 'san valentino', 'affetto']),
  'heart-straight': m(['cuori'], ['amore', 'cuore semplice', 'affetto']),
  heartbeat: m(['cuori', 'simboli'], ['battito', 'ecografia', 'vita', 'ritmo', 'cardiaco']),
  'hand-heart': m(['cuori', 'casa-famiglia'], ['mano', 'solidarieta', 'dono', 'cura', 'aiuto']),
  'heart-half': m(['cuori'], ['mezzo cuore', 'meta', 'diviso', 'amore']),
  infinity: m(['simboli', 'matrimonio'], ['infinito', 'per sempre', 'eterno', 'sempre']),
  star: m(['stelle', 'simboli'], ['stella', 'cielo', 'notte', 'preferito']),
  'star-four': m(['stelle', 'decorazioni'], ['stella a quattro punte', 'brillante', 'scintilla']),
  sparkle: m(['stelle', 'decorazioni'], ['scintilla', 'brillantini', 'magia', 'luccichio']),
  'shooting-star': m(['stelle', 'decorazioni'], ['cadente', 'desiderio', 'cometa', 'espressione']),
  'moon-stars': m(['lune', 'stelle', 'neonati'], ['luna', 'notte', 'ninna nanna', 'buonanotte', 'nanna', 'sogni']),
  moon: m(['lune'], ['luna', 'mezzaluna', 'notte', 'sogni', 'crescente']),
  sun: m(['natura', 'simboli'], ['sole', 'estate', 'giorno', 'raggi', 'caldo']),
  cloud: m(['natura', 'neonati'], ['nuvola', 'cielo', 'meteo', 'nuvoletta']),
  rainbow: m(['natura', 'neonati', 'decorazioni'], ['arcobaleno', 'colori', 'speranza', 'pioggia']),
  baby: m(['neonati', 'casa-famiglia'], ['bambino', 'neonato', 'bebe', 'nascita', 'figlio', 'figlia', 'bimbo']),
  'baby-carriage': m(['neonati', 'casa-famiglia'], ['carrozzina', 'passeggino', 'nascita', 'neonato', 'bebe']),
  balloon: m(['giochi', 'eventi', 'decorazioni'], ['palloncino', 'festa', 'compleanno', 'pallone']),
  egg: m(['neonati', 'natura'], ['uovo', 'pasqua', 'nascita', 'pulcino']),
  feather: m(['natura', 'decorazioni'], ['piuma', 'uccello', 'leggerezza', 'penna']),
  diamond: m(['simboli', 'decorazioni', 'matrimonio'], ['diamante', 'gioiello', 'brillante', 'anniversario', 'gemma']),
  champagne: m(['eventi', 'matrimonio'], ['brindisi', 'spumante', 'festa', 'festeggiare', 'bollicine']),
  wine: m(['eventi'], ['vino', 'calice', 'brindisi', 'cena', 'bicchiere']),
  church: m(['matrimonio', 'simboli'], ['chiesa', 'nozze', 'cerimonia', 'battesimo', 'comunione']),
  crown: m(['decorazioni', 'simboli'], ['corona', 're', 'regina', 'principe', 'principessa', 'reale']),
  bell: m(['eventi', 'decorazioni'], ['campana', 'campanello', 'notifica', 'natale']),
  envelope: m(['simboli', 'eventi'], ['busta', 'lettera', 'invito', 'messaggio', 'posta', 'mail']),
  flower: m(['natura', 'decorazioni'], ['fiore', 'margherita', 'primavera', 'petali']),
  'flower-lotus': m(['natura', 'decorazioni'], ['loto', 'fiore', 'yoga', 'zen', 'ninfea']),
  'flower-tulip': m(['natura', 'decorazioni'], ['tulipano', 'fiore', 'primavera']),
  leaf: m(['natura'], ['foglia', 'albero', 'verde', 'autunno', 'bio']),
  clover: m(['natura', 'simboli'], ['quadrifoglio', 'fortuna', 'trifoglio', 'portafortuna']),
  tree: m(['natura', 'casa-famiglia'], ['albero', 'famiglia', 'radici', 'genealogico']),
  'potted-plant': m(['natura', 'casa-famiglia'], ['pianta', 'vaso', 'casa', 'giardino']),
  butterfly: m(['animali', 'natura', 'decorazioni'], ['farfalla', 'insetto', 'primavera', 'trasformazione']),
  bird: m(['animali', 'natura'], ['uccello', 'uccellino', 'passero', 'volo', 'pennuto']),
  snowflake: m(['natura', 'decorazioni'], ['fiocco di neve', 'neve', 'inverno', 'ghiaccio', 'natale']),
  house: m(['casa-famiglia'], ['casa', 'abitazione', 'nuova casa', 'famiglia', 'dimora']),
  'house-line': m(['casa-famiglia'], ['casetta', 'casa', 'abitazione', 'contorno']),
  key: m(['casa-famiglia', 'simboli'], ['chiave', 'serratura', 'nuova casa', 'chiavi']),
  door: m(['casa-famiglia'], ['porta', 'ingresso', 'entrata', 'uscio']),
  couch: m(['casa-famiglia'], ['divano', 'salotto', 'arredamento', 'sofa']),
  coffee: m(['casa-famiglia', 'eventi'], ['caffe', 'tazza', 'colazione', 'bar', 'te', 'pausa']),
  'map-pin': m(['simboli'], ['posizione', 'luogo', 'mappa', 'indirizzo', 'segnaposto']),
  'paw-print': m(['animali'], ['zampa', 'zampetta', 'impronta', 'cane', 'gatto', 'animale domestico']),
  dog: m(['animali'], ['cane', 'cagnolino', 'cucciolo', 'amico', 'fido']),
  cat: m(['animali'], ['gatto', 'gattino', 'micio', 'felino']),
  bone: m(['animali'], ['osso', 'cane', 'ossicino']),
  fish: m(['animali', 'natura'], ['pesce', 'mare', 'acquario', 'pesciolino']),
  rabbit: m(['animali'], ['coniglio', 'coniglietto', 'pasqua', 'lepre']),
  horse: m(['animali'], ['cavallo', 'cavallino', 'equitazione', 'pony']),
  storefront: m(['simboli'], ['negozio', 'bottega', 'attivita', 'apertura', 'inaugurazione']),
  'shopping-bag': m(['simboli'], ['borsa', 'shopping', 'spesa', 'acquisti', 'sacchetto']),
  handshake: m(['simboli'], ['stretta di mano', 'accordo', 'amicizia', 'patto', 'collaborazione']),
  scissors: m(['simboli'], ['forbici', 'taglio', 'inaugurazione', 'nastro']),
  rocket: m(['giochi', 'simboli'], ['razzo', 'spazio', 'lancio', 'partenza', 'avvio']),
  tag: m(['simboli'], ['etichetta', 'cartellino', 'prezzo', 'nome']),
  'seal-check': m(['simboli'], ['sigillo', 'approvato', 'certificato', 'qualita', 'verificato', 'spunta']),
  cake: m(['eventi'], ['torta', 'compleanno', 'dolce', 'festa', 'pasticceria']),
  confetti: m(['eventi', 'decorazioni'], ['coriandoli', 'festa', 'party', 'celebrazione', 'festeggiare']),
  gift: m(['eventi', 'giochi'], ['regalo', 'pacco', 'dono', 'sorpresa', 'presente']),
  'graduation-cap': m(['eventi', 'simboli'], ['laurea', 'tocco', 'diploma', 'studio', 'cappello']),
  trophy: m(['eventi', 'simboli'], ['trofeo', 'coppa', 'vittoria', 'premio', 'campione']),
  medal: m(['eventi', 'simboli'], ['medaglia', 'premio', 'vittoria', 'podio']),
  'music-notes': m(['simboli', 'decorazioni'], ['note', 'musica', 'canzone', 'melodia', 'ninna nanna']),
  airplane: m(['simboli'], ['aereo', 'viaggio', 'volo', 'vacanza', 'aeroplano']),
  camera: m(['simboli', 'eventi'], ['fotocamera', 'foto', 'fotografia', 'ricordo', 'macchina fotografica']),
  anchor: m(['simboli'], ['ancora', 'mare', 'marinaio', 'nave', 'barca']),
  'calendar-heart': m(['eventi', 'simboli'], ['calendario', 'data', 'anniversario', 'giorno speciale', 'appuntamento']),
  smiley: m(['simboli', 'giochi'], ['faccina', 'sorriso', 'felice', 'emoji', 'allegria', 'sorridente']),
};

/** Categoria di ripiego per le icone senza metadati, in base al gruppo originale. */
const GROUP_FALLBACK: Readonly<Record<string, string>> = {
  cuori: 'cuori',
  stelle: 'stelle',
  nascita: 'neonati',
  matrimonio: 'matrimonio',
  natura: 'natura',
  casa: 'casa-famiglia',
  animali: 'animali',
  attivita: 'simboli',
  eventi: 'eventi',
};

export interface CatalogIcon extends IconInfo {
  /** Larghezza e altezza del viewBox (per le icone della libreria coincidono con `vb`). */
  vbW: number;
  vbH: number;
  categories: string[];
  /** Parole chiave italiane (minuscole, senza accenti). */
  keywords: string[];
  source: 'libreria' | 'personalizzata';
  fillRule: 'nonzero' | 'evenodd';
}

interface SearchIndex {
  label: string;
  labelWords: string[];
  keyWords: string[];
  keywordPhrases: string[];
  keywordWords: string[];
}

export interface IconCatalog {
  readonly icons: readonly CatalogIcon[];
  readonly categories: readonly IconCategory[];
  readonly byKey: ReadonlyMap<string, CatalogIcon>;
  /** Indice di ricerca precalcolato (uso interno). */
  readonly index: ReadonlyMap<string, SearchIndex>;
}

// ---------------------------------------------------------------------------------------------
// Testo

/** Minuscolo, senza accenti né punteggiatura, spazi singoli. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const words = (text: string): string[] => normalizeText(text).split(' ').filter(Boolean);

/** Distanza di modifica (inserimenti, cancellazioni, sostituzioni), con taglio oltre `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_v, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = row;
  }
  return prev[b.length]!;
}

// ---------------------------------------------------------------------------------------------
// Costruzione

function buildIndex(icon: CatalogIcon): SearchIndex {
  const label = normalizeText(icon.label);
  const keywordPhrases = icon.keywords.map(normalizeText).filter(Boolean);
  return {
    label,
    labelWords: label.split(' ').filter(Boolean),
    keyWords: icon.key.split(/[-_\s]+/).map(normalizeText).filter(Boolean),
    keywordPhrases,
    keywordWords: [...new Set(keywordPhrases.flatMap((p) => p.split(' ')))],
  };
}

function toCatalogIcon(icon: IconInfo, metaTable: Readonly<Record<string, IconMeta>>): CatalogIcon {
  const meta = metaTable[icon.key];
  const categories = meta?.categories ?? [GROUP_FALLBACK[icon.group] ?? 'simboli'];
  return {
    ...icon,
    vbW: icon.vb,
    vbH: icon.vb,
    categories: [...new Set(categories)],
    keywords: [...new Set((meta?.keywords ?? []).map(normalizeText).filter(Boolean))],
    source: 'libreria',
    fillRule: 'nonzero',
  };
}

function assemble(icons: CatalogIcon[], categories: readonly IconCategory[]): IconCatalog {
  const byKey = new Map<string, CatalogIcon>();
  const index = new Map<string, SearchIndex>();
  for (const icon of icons) {
    byKey.set(icon.key, icon);
    index.set(icon.key, buildIndex(icon));
  }
  return { icons, categories, byKey, index };
}

/** Catalogo delle icone della libreria (o di un elenco dato, per i test e per le estensioni). */
export function createCatalog(
  icons: readonly IconInfo[] = ICONS,
  meta: Readonly<Record<string, IconMeta>> = ICON_META,
  categories: readonly IconCategory[] = ICON_CATEGORIES,
): IconCatalog {
  return assemble(icons.map((i) => toCatalogIcon(i, meta)), categories);
}

export interface CustomIconInput {
  label: string;
  svg: SvgIcon;
  keywords?: string[];
}

const slug = (text: string): string => normalizeText(text).replace(/ /g, '-').slice(0, 30) || 'icona';

/** Nuovo catalogo con le icone personalizzate (da `importSvg`) nella categoria "Le mie icone". */
export function withCustomIcons(catalog: IconCatalog, customs: readonly CustomIconInput[]): IconCatalog {
  const icons = [...catalog.icons];
  const taken = new Set(icons.map((i) => i.key));
  for (const c of customs) {
    const base = `custom-${slug(c.label)}`;
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
    taken.add(key);
    icons.push({
      key,
      label: c.label.trim().slice(0, 40) || 'SVG personalizzato',
      group: CUSTOM_CATEGORY,
      vb: Math.max(c.svg.vbW, c.svg.vbH),
      d: c.svg.d,
      vbW: c.svg.vbW,
      vbH: c.svg.vbH,
      categories: [CUSTOM_CATEGORY],
      keywords: [...new Set((c.keywords ?? []).map(normalizeText).filter(Boolean))],
      source: 'personalizzata',
      fillRule: c.svg.fillRule,
    });
  }
  return assemble(icons, catalog.categories);
}

// ---------------------------------------------------------------------------------------------
// Ricerca

export interface IconQuery {
  /** Testo libero: tutte le parole devono trovare corrispondenza. */
  text?: string;
  /** Almeno una di queste categorie. Vuoto/assente = tutte. */
  categories?: readonly string[];
  /** Gruppi originali della libreria (cuori, stelle, nascita…). */
  groups?: readonly string[];
  source?: CatalogIcon['source'];
  /** `rilevanza` (predefinito con testo) o `alfabetico`; senza testo l'ordine è quello del catalogo. */
  sort?: 'rilevanza' | 'alfabetico';
  limit?: number;
  offset?: number;
}

export interface IconHit {
  icon: CatalogIcon;
  /** Punteggio di pertinenza (0 se non c'è testo). */
  score: number;
}

export interface IconSearchResult {
  hits: IconHit[];
  /** Numero totale di risultati prima di `limit`/`offset`. */
  total: number;
}

/** Punteggio di una parola della ricerca contro l'indice di un'icona; 0 = nessuna corrispondenza. */
function scoreToken(token: string, ix: SearchIndex): number {
  let best = 0;
  const bump = (v: number) => {
    if (v > best) best = v;
  };
  if (ix.labelWords.includes(token)) bump(100);
  if (ix.keyWords.includes(token)) bump(90);
  if (ix.keywordPhrases.includes(token) || ix.keywordWords.includes(token)) bump(70);
  if (best >= 100) return best;
  if (ix.labelWords.some((w) => w.startsWith(token))) bump(80);
  if (ix.keywordWords.some((w) => w.startsWith(token))) bump(55);
  if (token.length >= 3) {
    if (ix.label.includes(token)) bump(40);
    if (ix.keywordWords.some((w) => w.includes(token))) bump(30);
  }
  if (best === 0 && token.length >= 4) {
    const max = token.length >= 8 ? 2 : 1;
    const pool = [...ix.labelWords, ...ix.keywordWords, ...ix.keyWords];
    if (pool.some((w) => w.length >= 3 && editDistance(token, w, max) <= max)) bump(20);
  }
  return best;
}

/** Cerca nel catalogo. Non modifica nulla e non lancia eccezioni per query vuote o strane. */
export function searchIcons(catalog: IconCatalog, query: IconQuery = {}): IconSearchResult {
  const tokens = words(typeof query.text === 'string' ? query.text : '');
  const wanted = query.categories?.length ? new Set(query.categories) : null;
  const groups = query.groups?.length ? new Set(query.groups) : null;
  const phrase = tokens.join(' ');

  const hits: IconHit[] = [];
  for (const icon of catalog.icons) {
    if (wanted && !icon.categories.some((c) => wanted.has(c))) continue;
    if (groups && !groups.has(icon.group)) continue;
    if (query.source && icon.source !== query.source) continue;
    if (tokens.length === 0) {
      hits.push({ icon, score: 0 });
      continue;
    }
    const ix = catalog.index.get(icon.key)!;
    let total = 0;
    let all = true;
    for (const t of tokens) {
      const s = scoreToken(t, ix);
      if (s === 0) {
        all = false;
        break;
      }
      total += s;
    }
    if (!all) continue;
    if (ix.label === phrase) total += 50;
    else if (ix.keywordPhrases.includes(phrase)) total += 20;
    hits.push({ icon, score: total });
  }

  const sort = query.sort ?? (tokens.length ? 'rilevanza' : 'catalogo');
  if (sort === 'rilevanza') {
    hits.sort((a, b) => b.score - a.score || a.icon.label.localeCompare(b.icon.label, 'it') || a.icon.key.localeCompare(b.icon.key));
  } else if (sort === 'alfabetico') {
    hits.sort((a, b) => a.icon.label.localeCompare(b.icon.label, 'it') || a.icon.key.localeCompare(b.icon.key));
  }
  const total = hits.length;
  const offset = Math.max(0, Math.floor(query.offset ?? 0)) || 0;
  const limit = query.limit === undefined ? total : Math.max(0, Math.floor(query.limit)) || 0;
  return { hits: hits.slice(offset, offset + limit), total };
}

export interface CategoryCount {
  id: string;
  label: string;
  count: number;
}

/** Quante icone ha ogni categoria (anche zero), eventualmente restringendo con una ricerca testuale. */
export function categoryCounts(catalog: IconCatalog, text = ''): CategoryCount[] {
  return catalog.categories.map((c) => ({
    id: c.id,
    label: c.label,
    count: searchIcons(catalog, { text, categories: [c.id] }).total,
  }));
}

// ---------------------------------------------------------------------------------------------
// Preferiti e recenti (liste di chiavi, senza stato nascosto)

/** Aggiunge o toglie una chiave dai preferiti, senza modificare l'elenco originale. */
export function toggleFavorite(favorites: readonly string[], key: string): string[] {
  return favorites.includes(key) ? favorites.filter((k) => k !== key) : [...favorites, key];
}

/** Mette in testa una chiave tra le usate di recente, senza duplicati e con un massimo. */
export function pushRecent(recent: readonly string[], key: string, max = 12): string[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, Math.max(0, max));
}

/** Icone del catalogo per un elenco di chiavi, nell'ordine dato; le chiavi sconosciute sono ignorate. */
export function iconsByKeys(catalog: IconCatalog, keys: readonly string[]): CatalogIcon[] {
  return keys.map((k) => catalog.byKey.get(k)).filter((i): i is CatalogIcon => i !== undefined);
}

// ---------------------------------------------------------------------------------------------
// Inserimento nel progetto

/** Elemento icona da inserire nel progetto: libreria → `iconElement`, personalizzata → SVG importato. */
export function catalogIconToElement(
  icon: CatalogIcon,
  x: number,
  y: number,
  size: number,
  color: string,
): IconElement {
  if (icon.source === 'personalizzata') {
    return svgIconToElement({ d: icon.d, vbW: icon.vbW, vbH: icon.vbH, fillRule: icon.fillRule }, icon.label, x, y, size, color);
  }
  return iconElement(icon.key, x, y, size, color);
}
