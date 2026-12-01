import type { Mesh } from '../geometry/mesh.ts';

/** STL binario con intestazione "Memory Card Studio - <nome>". */
export function writeBinaryStl(mesh: Mesh, name: string): Uint8Array<ArrayBuffer> {
  const { pos, tri } = mesh;
  const count = tri.length / 3;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);

  const header = `Memory Card Studio - ${name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i) & 127);
  view.setUint32(80, count, true);

  let offset = 84;
  for (let t = 0; t < count; t++) {
    const a = vertex(pos, tri[t * 3]!);
    const b = vertex(pos, tri[t * 3 + 1]!);
    const c = vertex(pos, tri[t * 3 + 2]!);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
    let nx = u[1] * v[2] - u[2] * v[1];
    let ny = u[2] * v[0] - u[0] * v[2];
    let nz = u[0] * v[1] - u[1] * v[0];
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    for (const value of [nx, ny, nz, ...a, ...b, ...c]) {
      view.setFloat32(offset, value, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

const vertex = (pos: Float32Array, index: number): [number, number, number] => [
  pos[index * 3]!,
  pos[index * 3 + 1]!,
  pos[index * 3 + 2]!,
];
