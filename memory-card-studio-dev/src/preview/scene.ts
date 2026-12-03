/**
 * Scena dell'anteprima 3D del piatto di stampa (Fase 4B), SENZA libreria grafica: descrive solo
 * quali mesh mostrare, dove e con quale colore. Un visualizzatore (Three.js, nell'app) legge `items`
 * e disegna; qui non c'è una seconda implementazione della geometria: le mesh dei supporti sono
 * quelle di `buildSupportComponents`, la card è l'estrusione del suo contorno (`shapeOutline`).
 *
 * LA CARD È UN INGOMBRO: contorno della forma × spessore massimo (base + rilievo più alto). I rilievi,
 * il testo e le icone non sono nella scena (richiedono il solido Manifold, non ancora integrato).
 *
 * Sistema: piatto 256 × 256 mm, X e Y sul piatto, Z in alto, mm, origine nell'angolo (0, 0).
 */
import type { Mesh } from '../geometry/mesh.ts';
import { IDENTITY_BASIS, transformMesh, validateMesh } from '../geometry/meshTools.ts';
import { extrudeProfile } from '../geometry/extrude.ts';
import { isDefaultShape, shapeOutline } from '../geometry/shapes.ts';
import { type CardDims, BED_SIZE, rectPolygon } from '../geometry/supports/common.ts';
import { type LayoutOptions, type SupportComponents, layoutOnBed } from '../geometry/supports/components.ts';
import type { Polygon } from '../geometry/flatten.ts';

export interface SceneItem {
  id: string;
  /** Etichetta da mostrare (nome della card o "supporto – parte"). */
  label: string;
  kind: 'card' | 'supporto';
  /** Colore "#RRGGBB" (card: quello richiesto, supporti: quello delle parti). */
  color: string;
  /** Mesh già posizionata sul piatto. */
  mesh: Mesh;
  /** [minX, minY, minZ, maxX, maxY, maxZ] sul piatto. */
  bounds: [number, number, number, number, number, number];
  /** Dimensioni [X, Y, Z] in mm. */
  size: [number, number, number];
}

export interface BedScene {
  bed: { size: number };
  items: SceneItem[];
  /** Avvisi di disposizione e della card; mai nascosti. */
  warnings: string[];
  /** Falso se qualcosa non entra nel piatto. */
  fits: boolean;
}

export interface SceneInput {
  /** Card da mostrare (facoltativa). */
  card?: { name: string; dims: CardDims; color: string };
  supports: readonly { name: string; components: SupportComponents }[];
  layout?: LayoutOptions;
}

/** Contorno della card con Y verso l'alto, nel rettangolo [0,w]×[0,h]. */
function cardOutline(dims: CardDims): { polygon: Polygon; warnings: string[] } {
  const warnings: string[] = [];
  if (isDefaultShape(dims.shape)) return { polygon: rectPolygon(0, 0, dims.width, dims.height), warnings: ['Card mostrata come rettangolo d\'ingombro (angoli arrotondati non rappresentati).'] };
  const outline = shapeOutline({ shape: dims.shape, width: dims.width, height: dims.height, cornerRadius: dims.cornerRadius ?? 0 });
  if (dims.cornerRadius === undefined) warnings.push('Raggio degli angoli non indicato: il contorno usa angoli vivi.');
  return { polygon: outline.map(([x, y]) => [x, dims.height - y] as [number, number]), warnings };
}

function itemOf(id: string, label: string, kind: SceneItem['kind'], color: string, mesh: Mesh): SceneItem {
  const r = validateMesh(mesh);
  const b = r.bounds;
  return { id, label, kind, color, mesh, bounds: b, size: [b[3] - b[0], b[4] - b[1], b[5] - b[2]] };
}

/** Costruisce la scena: card e supporti disposti sul piatto con `layoutOnBed`. */
export function buildBedScene(input: SceneInput): BedScene {
  const warnings: string[] = [];
  const entries: { id: string; width: number; depth: number; place: (x: number, y: number) => SceneItem[] }[] = [];

  if (input.card) {
    const { polygon, warnings: w } = cardOutline(input.card.dims);
    warnings.push(...w);
    const base = extrudeProfile([polygon], input.card.dims.thickness);
    const b = validateMesh(base).bounds;
    const card = input.card;
    entries.push({
      id: 'card',
      width: b[3] - b[0],
      depth: b[4] - b[1],
      place: (x, y) => [itemOf('card', card.name, 'card', card.color, transformMesh(base, IDENTITY_BASIS, [x - b[0], y - b[1], 0]))],
    });
  }
  input.supports.forEach((s, i) => {
    const id = `supporto-${i + 1}`;
    entries.push({
      id,
      width: s.components.size[0],
      depth: s.components.size[1],
      place: (x, y) =>
        s.components.parts.map((p) => itemOf(`${id}/${p.id}`, `${s.name} – ${p.name}`, 'supporto', p.color, transformMesh(p.mesh, IDENTITY_BASIS, [x, y, 0]))),
    });
  });

  const layout = layoutOnBed(entries.map(({ id, width, depth }) => ({ id, width, depth })), input.layout);
  warnings.push(...layout.warnings);
  const items = entries.flatMap((e, i) => e.place(layout.placements[i]!.x, layout.placements[i]!.y));
  const fits = layout.ok && items.every((it) => it.bounds[2] >= -1e-6 && it.bounds[5] <= BED_SIZE);
  return { bed: { size: BED_SIZE }, items, warnings, fits };
}
