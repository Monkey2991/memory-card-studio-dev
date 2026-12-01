import type { Mesh } from '../geometry/mesh.ts';
import { assignSlots } from '../geometry/ams.ts';
import { createZip } from './zip.ts';

export interface ThreeMfPart {
  name: string;
  /** Colore "#RRGGBB". */
  color: string;
  mesh: Mesh;
}

/** Il piatto di stampa della A1 è 256×256 mm: la scheda viene centrata a (128, 128). */
export const BED_CENTER = 128;

const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Numero con al massimo 6 decimali, senza zeri finali e senza "-0". */
export const num = (n: number): string => {
  const t = n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
};

export interface ThreeMfInput {
  name: string;
  width: number;
  height: number;
  parts: ThreeMfPart[];
  /** Data scritta nei metadati (AAAA-MM-GG); default: oggi. */
  date?: string;
}

/** Costruisce i file XML del 3MF (senza comprimerli): utile per i test. */
export function buildThreeMfFiles(input: ThreeMfInput): Record<string, string> {
  const { parts } = input;
  const { slotBy } = assignSlots(parts);
  const title = xml(input.name);
  const date = input.date ?? new Date().toISOString().slice(0, 10);

  const bases = parts
    .map((p) => `<base name="${xml(p.name)}" displaycolor="${p.color.toUpperCase()}FF"/>`)
    .join('');

  const objects = parts.map((p, i) => {
    const { pos, tri } = p.mesh;
    const vertices: string[] = [];
    for (let k = 0; k < pos.length; k += 3) {
      vertices.push(`<vertex x="${num(pos[k]!)}" y="${num(pos[k + 1]!)}" z="${num(pos[k + 2]!)}"/>`);
    }
    const triangles: string[] = [];
    for (let k = 0; k < tri.length; k += 3) {
      triangles.push(`<triangle v1="${tri[k]}" v2="${tri[k + 1]}" v3="${tri[k + 2]}"/>`);
    }
    return `<object id="${i + 2}" type="model" pid="1" pindex="${i}" name="${xml(p.name)}"><mesh><vertices>${vertices.join('')}</vertices><triangles>${triangles.join('')}</triangles></mesh></object>`;
  });

  const rootId = parts.length + 2;
  const components = parts.map((_, i) => `<component objectid="${i + 2}"/>`).join('');
  const tx = num(BED_CENTER - input.width / 2);
  const ty = num(BED_CENTER - input.height / 2);

  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="it-IT" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"><metadata name="Title">${title}</metadata><metadata name="Application">Memory Card Studio</metadata><metadata name="CreationDate">${date}</metadata><resources><basematerials id="1">${bases}</basematerials>${objects.join('')}<object id="${rootId}" type="model" name="${title}"><components>${components}</components></object></resources><build><item objectid="${rootId}" transform="1 0 0 0 1 0 0 0 1 ${tx} ${ty} 0"/></build></model>`;

  const settings = `<?xml version="1.0" encoding="UTF-8"?>\n<config><object id="${rootId}"><metadata key="name" value="${title}"/><metadata key="extruder" value="1"/>${parts
    .map(
      (p, i) =>
        `<part id="${i + 2}" subtype="normal_part"><metadata key="name" value="${xml(p.name)}"/><metadata key="extruder" value="${slotBy.get(p.color.toUpperCase())}"/></part>`,
    )
    .join('')}</object></config>`;

  return {
    '[Content_Types].xml': `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>`,
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    '3D/3dmodel.model': model,
    'Metadata/model_settings.config': settings,
  };
}

export const writeThreeMf = (input: ThreeMfInput): Promise<Uint8Array<ArrayBuffer>> =>
  createZip(buildThreeMfFiles(input));
