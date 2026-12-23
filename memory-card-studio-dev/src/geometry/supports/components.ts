/**
 * Dai modelli dei supporti (Fase 2) ai solidi stampabili (Fase 3B).
 *
 * Questo modulo NON cambia la geometria dei supporti: converte ogni `SupportPart` in una mesh
 * chiusa (profilo piano estruso), la ruota nell'orientamento di stampa e ne calcola ingombro,
 * volume e avvertenze. Dispone poi più ingombri sul piatto da 256 × 256 mm.
 *
 * SISTEMA DI STAMPA (uscita): X e Y sono sul piano del piatto, Z è verso l'alto. Ogni supporto è
 * traslato in modo che il suo ingombro parta da (0, 0, 0).
 *
 * ORIENTAMENTI (solo rotazioni proprie, mai specchi):
 *  - 'in-uso': il supporto sta come viene usato, con Y (verso l'alto) che diventa Z di stampa e la
 *    profondità Z del supporto che diventa Y di stampa: (x, y, z) → (x, −z, y).
 *  - 'di-fianco': il profilo laterale giace sul piatto e la larghezza diventa l'altezza di stampa:
 *    (x, y, z) → (z, y, −x).
 * Orientamenti predefiniti, come concordato: tavolo 'in-uso', parete 'in-uso', cavalletto 'di-fianco'.
 *
 * LE PARTI RESTANO SEPARATE. Le mesh di parti che si toccano o si sovrappongono, concatenate, non
 * sono manifold (vedi meshTools.test.ts): finché non c'è un'unione booleana affidabile ogni parte è
 * una shell a sé, e `relation` dichiara se le shell si toccano o si sovrappongono.
 */
import { extrudeProfile } from '../extrude.ts';
import type { Mesh } from '../mesh.ts';
import { type Basis, type MeshReport, type Vec3, transformMesh, validateMesh } from '../meshTools.ts';
import { BED_SIZE, type SupportKind, type SupportModel, type SupportPart } from './common.ts';
import { connectedComponents, fuseParts } from './fuse.ts';

export type PrintOrientation = 'in-uso' | 'di-fianco';

export const DEFAULT_ORIENTATION: Readonly<Record<SupportKind, PrintOrientation>> = {
  tavolo: 'in-uso',
  parete: 'in-uso',
  cavalletto: 'di-fianco',
  fessura: 'in-uso',
  incastro: 'di-fianco',
};

/** Rotazione propria (determinante +1) di ciascun orientamento. */
export const ORIENTATION_BASIS: Readonly<Record<PrintOrientation, Basis>> = {
  'in-uso': [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  'di-fianco': [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
};

export type Bounds6 = [number, number, number, number, number, number];

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * Mesh di una parte nel sistema del supporto (X larghezza, Y alto, Z profondità), chiusa e con
 * triangoli antiorari visti dall'esterno.
 *  - 'frontale': profilo [x, y] estruso lungo Z da `origin`: coincide con la mesh estrusa.
 *  - 'laterale': profilo [z, y] estruso lungo X. L'estrusione dà (u, v, w) = (z, y, x); il passaggio
 *    a (x, y, z) scambia due assi (una riflessione), quindi si invertono anche i triangoli.
 */
export function partToMesh(part: SupportPart): Mesh {
  if (part.plane === 'malla') {
    if (!part.mesh) throw new Error(`La parte "${part.id}" è di tipo mesh ma non ha la mesh.`);
    return part.mesh;
  }
  const prism = extrudeProfile(part.profile, part.extrude, part.origin);
  if (part.plane === 'frontale') return prism;
  const pos = new Float32Array(prism.pos.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = prism.pos[i + 2]!; // x = w
    pos[i + 1] = prism.pos[i + 1]!; // y = v
    pos[i + 2] = prism.pos[i]!; // z = u
  }
  const tri = prism.tri.slice();
  for (let i = 0; i < tri.length; i += 3) {
    const t = tri[i + 1]!;
    tri[i + 1] = tri[i + 2]!;
    tri[i + 2] = t;
  }
  return { pos, tri };
}

const meshBounds = (m: Mesh): Bounds6 => {
  const b: Bounds6 = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = m.pos[i + k]!;
      if (v < b[k]!) b[k] = v;
      if (v > b[k + 3]!) b[k + 3] = v;
    }
  }
  return b;
};

export interface PrintPart {
  id: string;
  name: string;
  /** Colore esplicito "#RRGGBB" (nessun valore predefinito). */
  color: string;
  /** Mesh nel sistema di stampa, con l'ingombro del SUPPORTO che parte da (0, 0, 0). */
  mesh: Mesh;
  bounds: Bounds6;
  report: MeshReport;
}

/** Come stanno le parti tra loro: determina se servirebbe un'unione booleana. */
export type PartRelation = 'singola' | 'a-contatto' | 'sovrapposte' | 'indipendenti';

export interface SupportComponents {
  kind: SupportKind;
  orientation: PrintOrientation;
  parts: PrintPart[];
  /** Ingombro dell'insieme delle parti: [larghezza X, profondità Y, altezza Z] in mm. */
  size: Vec3;
  /** Volume totale delle shell in mm³ (somma, non unione: le parti sovrapposte contano due volte). */
  volumeMm3: number;
  triangles: number;
  relation: PartRelation;
  /** Vero se le parti del modello sono state fuse in un unico solido. */
  fused: boolean;
  /** Vero se le parti sono pezzi volutamente separati (ognuno fuso in sé): non vanno uniti. */
  independent: boolean;
  /** Componenti connesse reali (per vertici condivisi) sommate su tutte le parti esportate. */
  componentCount: number;
  /** Vero se tutte le parti sono shell chiuse e senza triangoli degeneri. */
  valid: boolean;
  /** Tutte le avvertenze: quelle del modello geometrico più quelle della conversione. */
  warnings: string[];
  /** Solo le avvertenze del modello geometrico (forme non rettangolari, geometria). */
  modelWarnings: string[];
  info: string[];
}

export interface ComponentOptions {
  /** Colore del supporto, "#RRGGBB". Obbligatorio: non esiste un colore predefinito. */
  color: string;
  /** Se omesso vale `DEFAULT_ORIENTATION[model.kind]`. */
  orientation?: PrintOrientation;
}

/** Sovrapposizione volumetrica tra i riquadri di ingombro di due parti (mm³). */
function boxOverlapVolume(a: Bounds6, b: Bounds6): number {
  let v = 1;
  for (let k = 0; k < 3; k++) {
    const d = Math.min(a[k + 3]!, b[k + 3]!) - Math.max(a[k]!, b[k]!);
    if (d <= 1e-6) return 0;
    v *= d;
  }
  return v;
}

/**
 * Solidi del supporto nel sistema del supporto. Fase 8: se tutte le parti sono profili laterali si
 * fondono in UN solo solido chiuso; se la fusione non riesce si ricade sulle shell separate.
 */
export function supportSolids(model: SupportModel): { sources: { id: string; name: string; mesh: Mesh }[]; fusedMesh: Mesh | null; fuseFailure: string | null } {
  let fusedMesh: Mesh | null = null;
  let fuseFailure: string | null = null;
  if (model.independentParts) {
    // Pezzi voluti separati: si fonde solo dentro ogni gruppo (es. gamba + spina + nervature).
    const groups = new Map<string, SupportPart[]>();
    for (const part of model.parts) {
      const key = part.group ?? part.id;
      groups.set(key, [...(groups.get(key) ?? []), part]);
    }
    const sources: { id: string; name: string; mesh: Mesh }[] = [];
    for (const [key, members] of groups) {
      const name = members[0]!.name;
      let mesh: Mesh;
      if (members.length === 1 && members[0]!.plane === 'malla') mesh = partToMesh(members[0]!);
      else if (members.every((q) => q.plane === 'laterale')) {
        mesh = fuseParts(members);
        const r = validateMesh(mesh);
        if (!(r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0 && r.volume > 0 && connectedComponents(mesh) === 1)) {
          throw new Error(`La fusione del pezzo "${name}" non ha prodotto un solido chiuso e unico.`);
        }
      } else throw new Error(`Il pezzo "${name}" mescola piani diversi: non fondibile.`);
      sources.push({ id: key, name, mesh });
    }
    return { sources, fusedMesh: sources[0]!.mesh, fuseFailure: null };
  }
  if (model.parts.length > 1 && model.parts.every((p) => p.plane === 'laterale')) {
    try {
      const m = fuseParts(model.parts);
      const r = validateMesh(m);
      if (r.watertight && r.nonManifoldEdges === 0 && r.degenerate === 0 && r.volume > 0 && connectedComponents(m) === 1) fusedMesh = m;
      else fuseFailure = 'La fusione delle parti non ha prodotto un solido chiuso e unico.';
    } catch (e) {
      fuseFailure = `Fusione delle parti non riuscita: ${(e as Error).message}`;
    }
  }
  const sources = fusedMesh ? [{ id: model.kind, name: `Supporto ${model.kind}`, mesh: fusedMesh }] : model.parts.map((p) => ({ id: p.id, name: p.name, mesh: partToMesh(p) }));
  return { sources, fusedMesh, fuseFailure };
}

/**
 * Converte un supporto in parti stampabili. Lancia `Error` se il colore o l'orientamento non sono
 * validi, `ProfileError` se un profilo non è triangolabile.
 */
export function buildSupportComponents(model: SupportModel, options: ComponentOptions): SupportComponents {
  if (typeof options?.color !== 'string' || !HEX_COLOR.test(options.color)) {
    throw new Error(`Colore del supporto non valido (${String(options?.color)}): serve un valore esplicito "#RRGGBB".`);
  }
  const orientation = options.orientation ?? DEFAULT_ORIENTATION[model.kind];
  const basis = ORIENTATION_BASIS[orientation];
  if (!basis) throw new Error(`Orientamento di stampa sconosciuto: ${String(orientation)}.`);
  if (model.parts.length === 0) throw new Error('Il supporto non ha parti.');

  const { sources, fusedMesh, fuseFailure } = supportSolids(model);
  let rotated = sources.map((p) => transformMesh(p.mesh, basis));
  if (model.independentParts) {
    // Pezzi separati: affiancati sul piatto (lungo Y di stampa) con 5 mm di distanza, ognuno con il minimo a 0.
    let cursor = 0;
    rotated = rotated.map((m) => {
      const b = meshBounds(m);
      const out = transformMesh(m, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [-b[0], cursor - b[1], -b[2]]);
      cursor += b[4] - b[1] + 5;
      return out;
    });
  }
  const all = rotated.map(meshBounds);
  const min: Vec3 = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.min(...all.map((b) => b[2]))];
  const parts: PrintPart[] = rotated.map((m, i) => {
    const mesh = transformMesh(m, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [-min[0], -min[1], -min[2]]);
    const src = sources[i]!;
    return { id: src.id, name: src.name, color: options.color, mesh, bounds: meshBounds(mesh), report: validateMesh(mesh) };
  });

  const size: Vec3 = [
    Math.max(...parts.map((p) => p.bounds[3])),
    Math.max(...parts.map((p) => p.bounds[4])),
    Math.max(...parts.map((p) => p.bounds[5])),
  ];
  let relation: PartRelation = parts.length === 1 ? 'singola' : model.independentParts ? 'indipendenti' : 'a-contatto';
  const components = parts.map((p) => connectedComponents(p.mesh));
  for (let i = 0; i < parts.length && relation !== 'sovrapposte' && !model.independentParts; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (boxOverlapVolume(parts[i]!.bounds, parts[j]!.bounds) > 0) {
        relation = 'sovrapposte';
        break;
      }
    }
  }
  const valid = parts.every((p) => p.report.finite && p.report.watertight && p.report.nonManifoldEdges === 0 && p.report.degenerate === 0 && p.report.volume > 0);
  const warnings: string[] = [...model.warnings];
  if (fuseFailure) warnings.push(fuseFailure);
  if (!valid) warnings.push('Almeno una parte non è una shell chiusa e valida: non esportare senza controllare.');
  if (relation === 'indipendenti') {
    // previsto dal progetto: nessun avviso
  } else if (relation === 'sovrapposte') {
    warnings.push('Le parti del supporto si sovrappongono: restano shell separate e vanno unite dallo slicer (nessuna unione booleana eseguita).');
  } else if (relation === 'a-contatto') {
    warnings.push('Le parti del supporto sono impilate a contatto: restano shell separate (nessuna unione booleana eseguita).');
  }
  const over = size[0] > BED_SIZE || size[1] > BED_SIZE || size[2] > BED_SIZE;
  if (over) warnings.push(`Ingombro ${size.map((v) => v.toFixed(1)).join(' × ')} mm oltre il piatto/volume di stampa di ${BED_SIZE} mm.`);

  const volumeMm3 = parts.reduce((s, p) => s + p.report.volume, 0);
  const triangles = parts.reduce((s, p) => s + p.report.triangles, 0);
  const info = [
    `Orientamento di stampa: ${orientation}.`,
    `Ingombro: ${size.map((v) => v.toFixed(1)).join(' × ')} mm (X × Y × Z di stampa).`,
    ...parts.map((p) => `Parte "${p.name}": ${p.report.triangles} triangoli, ${p.report.volume.toFixed(1)} mm³.`),
  ];
  return { kind: model.kind, orientation, parts, size, volumeMm3, triangles, relation, fused: fusedMesh !== null, independent: model.independentParts === true, componentCount: components.reduce((a, b) => a + b, 0), valid, warnings, modelWarnings: [...model.warnings], info };
}

// ---------------------------------------------------------------------------------------------
// Disposizione sul piatto
// ---------------------------------------------------------------------------------------------

export interface LayoutItem {
  id: string;
  /** Ingombro sul piatto in mm (X, Y). */
  width: number;
  depth: number;
}

export interface LayoutOptions {
  bed?: number;
  /** Margine dal bordo del piatto, mm. */
  margin?: number;
  /** Distanza minima tra due ingombri, mm. */
  gap?: number;
}

export interface Placement {
  id: string;
  /** Angolo minimo (x, y) dell'ingombro sul piatto, mm. */
  x: number;
  y: number;
  /** Falso se l'elemento non entra nell'area utile (resta posizionato ma segnalato). */
  fits: boolean;
}

export interface Layout {
  placements: Placement[];
  warnings: string[];
  /** Vero se tutti gli elementi entrano nell'area utile senza sovrapporsi. */
  ok: boolean;
}

/**
 * Dispone gli ingombri a righe (shelf packing) sul piatto, dal più profondo al più piccolo,
 * senza rotazioni. L'ordine dei risultati segue l'ordine di ingresso. Deterministico.
 * Un elemento che non entra viene segnalato e messo a (margine, margine).
 */
export function layoutOnBed(items: readonly LayoutItem[], options: LayoutOptions = {}): Layout {
  const bed = options.bed ?? BED_SIZE;
  const margin = options.margin ?? 5;
  const gap = options.gap ?? 5;
  for (const [n, v] of [['piatto', bed], ['margine', margin], ['distanza', gap]] as const) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`Disposizione: ${n} non valido (${String(v)}).`);
  }
  const usable = bed - 2 * margin;
  if (usable <= 0) throw new Error('Disposizione: il margine lascia un\'area utile nulla.');
  for (const it of items) {
    if (!(it.width > 0) || !(it.depth > 0) || !Number.isFinite(it.width) || !Number.isFinite(it.depth)) {
      throw new Error(`Disposizione: ingombro non valido per "${it.id}".`);
    }
  }
  if (new Set(items.map((it) => it.id)).size !== items.length) throw new Error('Disposizione: identificativi duplicati.');
  const order = items.map((it, i) => ({ it, i })).sort((a, b) => b.it.depth - a.it.depth || b.it.width - a.it.width || a.i - b.i);
  const out = new Map<string, Placement>();
  const warnings: string[] = [];
  let x = 0;
  let y = 0;
  let rowDepth = 0;
  for (const { it } of order) {
    if (it.width > usable + 1e-9 || it.depth > usable + 1e-9) {
      warnings.push(`"${it.id}": ingombro ${it.width.toFixed(1)} × ${it.depth.toFixed(1)} mm oltre l'area utile ${usable.toFixed(1)} × ${usable.toFixed(1)} mm (piatto ${bed} mm, margine ${margin} mm).`);
      out.set(it.id, { id: it.id, x: margin, y: margin, fits: false });
      continue;
    }
    if (x > 0 && x + it.width > usable + 1e-9) {
      x = 0;
      y += rowDepth + gap;
      rowDepth = 0;
    }
    if (y + it.depth > usable + 1e-9) {
      warnings.push(`"${it.id}": non c'è più spazio sul piatto (area utile ${usable.toFixed(1)} mm): servono più piatti.`);
      out.set(it.id, { id: it.id, x: margin, y: margin, fits: false });
      continue;
    }
    out.set(it.id, { id: it.id, x: margin + x, y: margin + y, fits: true });
    x += it.width + gap;
    rowDepth = Math.max(rowDepth, it.depth);
  }
  const placements = items.map((it) => out.get(it.id)!);
  return { placements, warnings, ok: placements.every((p) => p.fits) };
}
