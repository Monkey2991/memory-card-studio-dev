/**
 * Solido 3D reale della card (Fase 5): dal `CardModel` (buildModel) alle mesh chiuse.
 *
 * Struttura, la stessa del 3MF di riferimento: una BASE (da z = 0 a `baseThickness`, con il contorno
 * reale della forma e degli angoli) più una parte per ogni elemento di `model.parts`.
 *  - 'rilievo': prismi sopra la base, da z = baseThickness a baseThickness + altezza;
 *  - 'inciso': tasca nella base profonda `engraveDepth` (la base è una sola shell chiusa con le tasche);
 *  - 'filo': tasca come sopra, riempita da un intarsio del colore dell'elemento a filo con la faccia
 *    superiore della base (interpretazione documentata: il formato dell'originale non è nei test d'oro).
 *
 * I contorni di ogni elemento passano da `resolveFill`: la regola di riempimento (nonzero / evenodd) e
 * le sovrapposizioni interne diventano regioni semplici (contorno + fori), triangolabili.
 *
 * Nessuna unione booleana 3D: le parti restano shell separate che si toccano su facce piane (come nel
 * 3MF di riferimento). Le interferenze tra parti (rilievi che si sovrappongono, elementi fuori dal
 * contorno, rilievi sopra incisioni) sono segnalate come avvisi.
 */
import type { Mode } from '../domain/types.ts';
import { flattenPath, type Polygon } from './flatten.ts';
import { capAt, wallsOf } from './solids.ts';
import { extrudeProfile } from './extrude.ts';
import { IDENTITY_BASIS, type MeshReport, degenerateTriangles, mergeMeshes, transformMesh, validateMesh, weldVertices } from './meshTools.ts';
import type { Mesh } from './mesh.ts';
import type { CardModel, ModelPart } from './model.ts';
import { IDENTITY } from './matrix.ts';
import { type Region, PolygonOpsError, intersectionArea, regionProfile, regionsArea, resolveFill, resolveFillReport, resolveRegions } from './polygonOps.ts';
import { ProfileError } from './triangulate.ts';
import { MIN_FEATURE_WIDTH, thinFeatures } from './thinFeatures.ts';

export interface CardSolidPart {
  id: string;
  name: string;
  /** "#RRGGBB" dell'elemento (la base usa `baseColor`). */
  color: string;
  mode: Mode | 'base';
  role: 'base' | 'rilievo' | 'intarsio';
  mesh: Mesh;
  report: MeshReport;
}

export interface CardSolid {
  name: string;
  width: number;
  height: number;
  baseThickness: number;
  engraveDepth: number;
  /** Quota massima raggiunta (base + rilievo più alto). */
  thickness: number;
  parts: CardSolidPart[];
  /** Problemi non bloccanti: sovrapposizioni, elementi che sporgono, parti vuote. */
  warnings: string[];
  /** Problemi che vietano l'esportazione pur lasciando vedere la card (sbalzi nel vuoto, testi non costruibili). */
  blocking?: string[];
}

export type CardSolidOutcome = { ok: true; solid: CardSolid } | { ok: false; errors: string[] };

/** Area minima (mm²) sotto cui una sporgenza o una sovrapposizione è considerata rumore numerico. */
const AREA_TOLERANCE = 0.01;
/** Fondo minimo consigliato sotto un'incisione, in mm. */
const MIN_FLOOR = 0.4;
/** Oltre questa area (mm²) un rilievo che sporge dalla card non è più un dettaglio ma un errore. */
const MAX_OVERHANG = 0.5;

const isNum = (v: unknown, min = -Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v > min;

function checkModel(model: CardModel): string[] {
  const errors: string[] = [];
  if (!isNum(model.width, 0) || !isNum(model.height, 0)) errors.push('Dimensioni della card non valide: larghezza e altezza devono essere numeri positivi.');
  if (!isNum(model.baseThickness, 0)) errors.push('Spessore della base non valido: deve essere un numero positivo.');
  if (!isNum(model.engraveDepth, -1e-12) || model.engraveDepth < 0) errors.push('Profondità delle incisioni non valida: deve essere un numero non negativo.');
  else if (isNum(model.baseThickness, 0) && model.engraveDepth >= model.baseThickness) {
    errors.push(`Profondità delle incisioni (${model.engraveDepth} mm) non inferiore allo spessore della base (${model.baseThickness} mm): la base verrebbe bucata.`);
  }
  for (const p of model.parts) {
    if (p.mode === 'rilievo' && !isNum(p.height, 0)) errors.push(`"${p.name}": altezza del rilievo non valida (${String(p.height)} mm), serve un numero positivo.`);
    if (p.mode !== 'rilievo' && p.mode !== 'inciso' && p.mode !== 'filo') errors.push(`"${p.name}": modalità sconosciuta (${String(p.mode)}).`);
  }
  return errors;
}

const prisms = (regions: Region[], z0: number, height: number): Mesh =>
  mergeMeshes(regions.map((r) => extrudeRegion(r, height, z0)));

/**
 * Estrude una regione. Con punti esattamente allineati (tipico dei contorni vettorizzati da una foto) la
 * triangolazione può dover chiudere la forma con un triangolo di area nulla: in quel caso si riprova spostando
 * i vertici di frazioni di micron (0,3–1 µm, ben sotto la risoluzione di stampa) in modo deterministico.
 */
function extrudeRegion(r: Region, height: number, z0: number): Mesh {
  const profile = regionProfile(r);
  const first = extrudeProfile(profile, height, z0);
  if (degenerateTriangles(first) === 0) return first;
  for (const amp of [3e-4, 1e-3, 3e-3]) {
    let k = 0;
    const jitter = (v: number): number => v + amp * Math.sin(12.9898 * ++k + 78.233 * v);
    const moved = profile.map((ring) => ring.map(([x, y]): [number, number] => [jitter(x), jitter(y)]));
    try {
      const m = extrudeProfile(moved, height, z0);
      if (degenerateTriangles(m) === 0) return m;
    } catch {
      /* ProfileError: si prova con uno spostamento maggiore */
    }
  }
  return first;
}

const explain = (what: string, e: unknown): string => {
  if (e instanceof ProfileError || e instanceof PolygonOpsError) return `${what}: ${e.message}`;
  return `${what}: errore imprevisto (${e instanceof Error ? e.message : String(e)}).`;
};

/** Costruisce il solido della card. Non lancia eccezioni: restituisce `ok: false` con errori comprensibili. */
/** Guardia delle asole a parete del modello (vuota se non ci sono). */
const bp0Guard = (model: CardModel): Polygon[] => (model.backPockets ? model.backPockets.guard.flatMap((poly) => resolveFill([poly], 'nonzero').flatMap(regionProfile)) : []);

/**
 * Incavi a strati nel retro. `layers` = regioni scavate tra `from` e `to` (quote dal retro). Tra due
 * quote consecutive la regione scavata è l'unione degli strati che la coprono; dove cambia si chiudono
 * le facce: soffitto (verso il basso) dove l'incavo sotto non continua, ripiano (verso l'alto) dove
 * l'incavo comincia sopra. Il fondo del retro è il contorno meno la regione dell'intervallo più basso.
 */
export function layeredCutPieces(outlineSet: { rings: Polygon[] }, layers: readonly { from: number; to: number; regions: Region[] }[]): Mesh[] {
  const zs = [...new Set(layers.flatMap((l) => [l.from, l.to]))].sort((a, b) => a - b);
  if (zs[0] !== 0) throw new Error('Gli incavi devono partire dal retro (z = 0).');
  const intervals: Region[][] = [];
  for (let k = 0; k + 1 < zs.length; k++) {
    const mid = (zs[k]! + zs[k + 1]!) / 2;
    const covering = layers.filter((l) => l.from < mid && l.to > mid);
    if (covering.length === 0) {
      intervals.push([]);
    } else if (covering.length === 1) {
      intervals.push(covering[0]!.regions);
    } else {
      intervals.push(resolveRegions(covering.map((l) => ({ rings: l.regions.flatMap(regionProfile) })), (f) => f.some(Boolean)));
    }
  }
  const setOf = (regs: Region[]) => ({ rings: regs.flatMap(regionProfile) });
  const pieces: Mesh[] = [];
  const first = setOf(intervals[0]!);
  pieces.push(...(first.rings.length === 0 ? [capAt(outlineSet.rings, 0, 'giu')] : resolveRegions([outlineSet, first], (f) => f[0]! && !f[1]!).map((r) => capAt(regionProfile(r), 0, 'giu'))));
  intervals.forEach((regs, k) => {
    for (const r of regs) pieces.push(wallsOf(regionProfile(r), zs[k]!, zs[k + 1]!, 'destra'));
    const below = setOf(regs);
    const above = k + 1 < intervals.length ? setOf(intervals[k + 1]!) : { rings: [] as Polygon[] };
    const z = zs[k + 1]!;
    if (below.rings.length === 0 && above.rings.length === 0) return;
    if (above.rings.length === 0) {
      for (const r of regs) pieces.push(capAt(regionProfile(r), z, 'giu'));
    } else if (below.rings.length === 0) {
      for (const r of intervals[k + 1]!) pieces.push(capAt(regionProfile(r), z, 'su'));
    } else {
      for (const r of resolveRegions([below, above], (f) => f[0]! && !f[1]!)) pieces.push(capAt(regionProfile(r), z, 'giu'));
      for (const r of resolveRegions([below, above], (f) => !f[0]! && f[1]!)) pieces.push(capAt(regionProfile(r), z, 'su'));
    }
  });
  return pieces;
}

export function buildCardSolid(model: CardModel): CardSolidOutcome {
  const errors = checkModel(model);
  if (errors.length > 0) return { ok: false, errors };

  const warnings: string[] = [...model.warnings];
  // Problemi che non impediscono di mostrare la card ma ne vietano l'esportazione (vedi `checkCardExport`).
  const blocking: string[] = [...(model.problems ?? [])];
  const base = model.baseThickness;
  const depth = model.engraveDepth;

  // Contorno reale della card.
  let outline: Region;
  try {
    const regions = resolveFill(flattenPath(model.baseOutline, IDENTITY, model.height), 'nonzero');
    if (regions.length !== 1) throw new PolygonOpsError(`il contorno ha ${regions.length} regioni invece di una`);
    outline = regions[0]!;
  } catch (e) {
    return { ok: false, errors: [explain('Contorno della card non valido', e)] };
  }
  const outlineSet = { rings: regionProfile(outline) };

  // Regioni di ogni elemento (regola di riempimento e autointersezioni risolte).
  const regionsOf = new Map<ModelPart, Region[]>();
  for (const part of model.parts) {
    try {
      const { regions, overlaps } = resolveFillReport(flattenPath(part.d, part.transform, model.height), part.fillRule);
      if (overlaps > 0) warnings.push(`"${part.name}": ${overlaps} coppie di lettere o forme si sfiorano a pochi micron e non si sono potute unire: restano shell separate leggermente sovrapposte (controlla nello slicer).`);
      if (regions.length > 0) {
        const thin = thinFeatures(regions);
        if (thin.zones > 0) {
          const what = part.mode === 'inciso' ? 'scanalature' : 'rilievi';
          warnings.push(
            `"${part.name}": ${thin.zones === 1 ? 'una zona' : `${thin.zones} zone`} con ${what} più stretti di ${String(MIN_FEATURE_WIDTH).replace('.', ',')} mm (circa ${thin.area.toFixed(1).replace('.', ',')} mm²): con un ugello da 0,4 mm potrebbero non stamparsi o uscire incomplete. Ingrandisci l'elemento o scegli un carattere o un disegno più robusto.`,
          );
        }
      }
      if (regions.length === 0) warnings.push(`"${part.name}": nessuna geometria (percorso vuoto o troppo piccolo): ignorato.`);
      else regionsOf.set(part, regions);
    } catch (e) {
      return { ok: false, errors: [explain(`Elemento "${part.name}" non convertibile`, e)] };
    }
  }
  const setOf = (part: ModelPart) => ({ rings: regionsOf.get(part)!.flatMap(regionProfile) });
  const all = model.parts.filter((p) => regionsOf.has(p));
  const engraved = all.filter((p) => p.mode === 'inciso' || p.mode === 'filo');
  const reliefs = all.filter((p) => p.mode === 'rilievo');

  // Sporgenze dal contorno: le tasche devono stare dentro; i rilievi che sporgono sono solo un avviso.
  for (const p of engraved) {
    const outside = regionsArea(resolveRegions([outlineSet, setOf(p)], (f) => !f[0]! && f[1]!));
    if (outside > AREA_TOLERANCE) {
      errors.push(`"${p.name}" (${p.mode}) esce dal contorno della card di ${outside.toFixed(2)} mm²: spostalo o riducilo, un'incisione non può aprirsi sul bordo.`);
    }
  }
  for (const p of reliefs) {
    const outside = regionsArea(resolveRegions([outlineSet, setOf(p)], (f) => !f[0]! && f[1]!));
    if (outside > MAX_OVERHANG) {
      blocking.push(`"${p.name}" sporge dal contorno della card di ${outside.toFixed(2)} mm²: la parte in sbalzo si stamperebbe nel vuoto. Spostalo o riducilo dentro la card.`);
    } else if (outside > AREA_TOLERANCE) {
      warnings.push(`"${p.name}" sporge dal contorno della card di ${outside.toFixed(2)} mm²: la parte in sbalzo è sospesa nel vuoto.`);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  if (engraved.length > 0 && base - depth < MIN_FLOOR) {
    warnings.push(`Il fondo sotto le incisioni è spesso ${(base - depth).toFixed(2)} mm, meno di ${MIN_FLOOR} mm: la base può risultare fragile.`);
  }

  // Asole nel retro: devono stare dentro il contorno (con la parete minima) e non incontrare le incisioni.
  let back: { lipRegions: Region[]; channelRegions: Region[]; lipThickness: number; channelDepth: number } | undefined;
  if (model.backPockets) {
    const bp = model.backPockets;
    try {
      const lipRegions = bp.lip.flatMap((poly) => resolveFill([poly], 'nonzero'));
      const channelRegions = bp.channel.flatMap((poly) => resolveFill([poly], 'nonzero'));
      const guardSet = { rings: bp.guard.flatMap((poly) => resolveFill([poly], 'nonzero').flatMap(regionProfile)) };
      const chSet = { rings: channelRegions.flatMap(regionProfile) };
      const outside = regionsArea(resolveRegions([outlineSet, guardSet], (f) => !f[0]! && f[1]!));
      const depthTotal = bp.lipThickness + bp.channelDepth;
      if (base < depthTotal + 0.8) {
        blocking.push(`Le asole per il fissaggio a parete richiedono una base di almeno ${(depthTotal + 0.8).toFixed(1)} mm: la base è ${base} mm.`);
      } else if (outside > AREA_TOLERANCE) {
        blocking.push(`Le asole per il fissaggio a parete escono dal contorno della card o restano a meno della parete minima dal bordo (${outside.toFixed(2)} mm²): la forma non le contiene, usa una card più larga o un'altra forma.`);
      } else {
        const hit = engraved.filter((p) => intersectionArea(chSet, setOf(p)) > AREA_TOLERANCE);
        if (hit.length > 0 && base - depth < depthTotal + 0.6) {
          blocking.push(`Le asole per il fissaggio a parete incontrano l'incisione "${hit[0]!.name}": il fondo restante sarebbe sotto 0,6 mm. Sposta l'incisione o aumenta la base.`);
        } else {
          back = { lipRegions, channelRegions, lipThickness: bp.lipThickness, channelDepth: bp.channelDepth };
        }
      }
    } catch (e) {
      return { ok: false, errors: [explain('Asole per il fissaggio a parete non convertibili', e)] };
    }
  }

  // Incavi ciechi per i cavalletti a incastro (strati dal retro): stessi controlli delle asole.
  let layered: { from: number; to: number; regions: Region[] }[] | undefined;
  if (model.backSockets) {
    const bs = model.backSockets;
    try {
      const layers = bs.layers.map((l) => ({ from: l.from, to: l.to, regions: l.polygons.flatMap((poly) => resolveFill([poly], 'nonzero')) }));
      const guardSet = { rings: bs.guard.flatMap((poly) => resolveFill([poly], 'nonzero').flatMap(regionProfile)) };
      const outside = regionsArea(resolveRegions([outlineSet, guardSet], (f) => !f[0]! && f[1]!));
      const depthTotal = Math.max(...layers.map((l) => l.to));
      const cutSet = { rings: layers.flatMap((l) => l.regions.flatMap(regionProfile)) };
      if (base < depthTotal + bs.minResidual - 1e-9) {
        blocking.push(`Gli incavi per i cavalletti a incastro richiedono una base di almeno ${(depthTotal + bs.minResidual).toFixed(1)} mm (${depthTotal.toFixed(1)} mm di incavo + ${bs.minResidual} mm di parete residua verso il fronte): la base è ${base} mm.`);
      } else if (outside > AREA_TOLERANCE) {
        blocking.push(`Gli incavi per i cavalletti a incastro escono dal contorno della card o restano a meno della parete minima dal bordo (${outside.toFixed(2)} mm²): la forma non li contiene.`);
      } else if (back && intersectionArea({ rings: bp0Guard(model) }, guardSet) > AREA_TOLERANCE) {
        blocking.push('Gli incavi dei cavalletti si sovrappongono alle asole per il fissaggio a parete: sposta le asole o cambia le dimensioni.');
      } else {
        const hit = engraved.filter((p) => intersectionArea(cutSet, setOf(p)) > AREA_TOLERANCE);
        if (hit.length > 0 && base - depth < depthTotal + 0.6) {
          blocking.push(`Gli incavi dei cavalletti incontrano l'incisione "${hit[0]!.name}": il fondo restante sarebbe sotto 0,6 mm. Sposta l'incisione o aumenta la base.`);
        } else {
          layered = layers;
        }
      }
    } catch (e) {
      return { ok: false, errors: [explain('Incavi per i cavalletti non convertibili', e)] };
    }
  }

  const parts: CardSolidPart[] = [];
  try {
    // Base: una sola shell chiusa, con le tasche delle incisioni e dei filo e, se presenti, le asole nel retro.
    let baseMesh: Mesh;
    if (engraved.length === 0 && !back && !layered) {
      baseMesh = extrudeProfile(regionProfile(outline), base);
    } else {
      const sets = [outlineSet, ...engraved.map(setOf)];
      const pocket = engraved.length === 0 ? [] : resolveRegions(sets, (f) => f[0]! && f.slice(1).some(Boolean));
      const top = engraved.length === 0 ? [outline] : resolveRegions(sets, (f) => f[0]! && !f.slice(1).some(Boolean));
      const pieces: Mesh[] = [
        wallsOf(regionProfile(outline), 0, base, 'sinistra'),
        ...top.map((r) => capAt(regionProfile(r), base, 'su')),
        ...pocket.flatMap((r) => [wallsOf(regionProfile(r), base - depth, base, 'destra'), capAt(regionProfile(r), base - depth, 'su')]),
      ];
      if (layered) {
        // Strati di incavi (anche insieme alle asole a parete): vedi layeredCutPieces.
        const all = [...layered];
        if (back) {
          all.push({ from: 0, to: back.lipThickness, regions: back.lipRegions }, { from: back.lipThickness, to: back.lipThickness + back.channelDepth, regions: back.channelRegions });
        }
        pieces.push(...layeredCutPieces(outlineSet, all));
      } else if (back) {
        // Fondo con le aperture a goccia, ripiano di ritenuta, pareti dei canali e loro soffitto.
        const lipSet = { rings: back.lipRegions.flatMap(regionProfile) };
        const chSet = { rings: back.channelRegions.flatMap(regionProfile) };
        const bottom = resolveRegions([outlineSet, lipSet], (f) => f[0]! && !f[1]!);
        const ledge = resolveRegions([chSet, lipSet], (f) => f[0]! && !f[1]!);
        const t1 = back.lipThickness;
        const t2 = t1 + back.channelDepth;
        pieces.push(
          ...bottom.map((r) => capAt(regionProfile(r), 0, 'giu')),
          ...back.lipRegions.flatMap((r) => [wallsOf(regionProfile(r), 0, t1, 'destra')]),
          ...ledge.map((r) => capAt(regionProfile(r), t1, 'su')),
          ...back.channelRegions.flatMap((r) => [wallsOf(regionProfile(r), t1, t2, 'destra'), capAt(regionProfile(r), t2, 'giu')]),
        );
      } else {
        pieces.push(capAt(regionProfile(outline), 0, 'giu'));
      }
      baseMesh = weldVertices(mergeMeshes(pieces));
    }
    const baseWelded = weldVertices(baseMesh);
    parts.push({ id: 'base', name: 'Base', color: model.baseColor, mode: 'base', role: 'base', mesh: baseWelded, report: validateMesh(baseWelded) });

    for (const p of all) {
      const regions = regionsOf.get(p)!;
      if (p.mode === 'rilievo') {
        const mesh = weldVertices(prisms(regions, base, p.height));
        parts.push({ id: p.id, name: p.name, color: p.color, mode: p.mode, role: 'rilievo', mesh, report: validateMesh(mesh) });
      } else if (p.mode === 'filo') {
        const mesh = weldVertices(prisms(regions, base - depth, depth > 0 ? depth : base));
        parts.push({ id: p.id, name: p.name, color: p.color, mode: p.mode, role: 'intarsio', mesh, report: validateMesh(mesh) });
      }
    }
  } catch (e) {
    return { ok: false, errors: [explain('Costruzione del solido non riuscita', e)] };
  }

  // Interferenze tra gli elementi (le parti restano shell separate: vanno solo segnalate).
  const boxes = new Map(all.map((p) => {
    const pts = regionsOf.get(p)!.flatMap((r) => r.outer);
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    return [p, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const];
  }));
  const overlap = (a: ModelPart, b: ModelPart): boolean => {
    const x = boxes.get(a)!, y = boxes.get(b)!;
    return x[0] < y[2] && y[0] < x[2] && x[1] < y[3] && y[1] < x[3];
  };
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!, b = all[j]!;
      if (!overlap(a, b)) continue;
      const area = intersectionArea(setOf(a), setOf(b));
      if (area <= AREA_TOLERANCE) continue;
      const reliefA = a.mode === 'rilievo', reliefB = b.mode === 'rilievo';
      if (reliefA && reliefB) warnings.push(`"${a.name}" e "${b.name}" si sovrappongono (${area.toFixed(2)} mm²): sono shell separate che si compenetrano.`);
      else if (reliefA !== reliefB) warnings.push(`"${reliefA ? a.name : b.name}" (rilievo) copre "${reliefA ? b.name : a.name}" (${(reliefA ? b : a).mode}) per ${area.toFixed(2)} mm²: il rilievo poggia sopra l'incisione.`);
      else warnings.push(`"${a.name}" e "${b.name}" (incisioni) si sovrappongono per ${area.toFixed(2)} mm².`);
    }
  }

  // Controllo finale di ogni shell: se non è valida non si consegna.
  const bad = parts.filter((p) => !(p.report.finite && p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.degenerate === 0 && p.report.volume > 0));
  if (bad.length > 0) {
    return {
      ok: false,
      errors: bad.map((p) => `Parte "${p.name}" non valida: ${!p.report.finite ? 'coordinate non finite' : !p.report.watertight ? 'superficie non chiusa' : p.report.nonManifoldEdges !== 0 ? `${p.report.nonManifoldEdges} spigoli non manifold` : p.report.degenerate !== 0 ? 'triangoli degeneri' : 'volume nullo o negativo'}.`),
    };
  }
  const thickness = Math.max(...parts.map((p) => p.report.bounds[5]));
  return {
    ok: true,
    solid: { name: model.name, width: model.width, height: model.height, baseThickness: base, engraveDepth: depth, thickness, parts, warnings, ...(blocking.length > 0 ? { blocking } : {}) },
  };
}

/** Sposta tutte le parti del solido (per la disposizione sul piatto). Non modifica l'ingresso. */
export function translateSolid(solid: CardSolid, dx: number, dy: number, dz = 0): CardSolid {
  return { ...solid, parts: solid.parts.map((p) => ({ ...p, mesh: transformMesh(p.mesh, IDENTITY_BASIS, [dx, dy, dz]) })) };
}
