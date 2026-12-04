/** Lettura di ZIP, STL binari e oggetti 3MF per i test (nessuna dipendenza). */
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { crc32 } from '../src/export/zip.ts';
import type { Mesh } from '../src/geometry/mesh.ts';

/** Legge uno ZIP verificando firme, dimensioni e CRC di ogni voce. */
export function unzip(buf: Uint8Array): Record<string, Buffer> {
  const b = Buffer.from(buf);
  const out: Record<string, Buffer> = {};
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, 'fine archivio presente');
  const count = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014b50, 'firma directory centrale');
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const usize = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28);
    const elen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const lho = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const start = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    const data = b.subarray(start, start + csize);
    const content = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data);
    assert.equal(content.length, usize, `dimensione di ${name}`);
    assert.equal(crc32(content), crc, `CRC di ${name}`);
    out[name] = content;
    p += 46 + nlen + elen + clen;
  }
  return out;
}

/** Rilegge uno STL binario (84 + 50 × triangoli byte). */
export function stlToMesh(buf: Uint8Array): Mesh {
  const b = Buffer.from(buf);
  const n = b.readUInt32LE(80);
  assert.equal(b.length, 84 + n * 50, 'dimensione STL = 84 + 50 × triangoli');
  const pos = new Float32Array(n * 9);
  const tri = new Uint32Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) pos[t * 9 + k] = b.readFloatLE(o + k * 4);
    for (let k = 0; k < 3; k++) tri[t * 3 + k] = t * 3 + k;
  }
  return { pos, tri };
}

/** Nome, mesh e volume di ogni oggetto con mesh di un 3MF (testo di `3D/3dmodel.model`). */
export function threeMfObjects(model: string): { id: number; name: string; mesh: Mesh }[] {
  const out: { id: number; name: string; mesh: Mesh }[] = [];
  for (const m of model.matchAll(/<object id="(\d+)"[^>]*?name="([^"]*)"[^>]*><mesh><vertices>(.*?)<\/vertices><triangles>(.*?)<\/triangles><\/mesh><\/object>/g)) {
    const v = [...m[3]!.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].flatMap((x) => [Number(x[1]), Number(x[2]), Number(x[3])]);
    const t = [...m[4]!.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].flatMap((x) => [Number(x[1]), Number(x[2]), Number(x[3])]);
    out.push({ id: Number(m[1]), name: m[2]!, mesh: { pos: Float32Array.from(v), tri: Uint32Array.from(t) } });
  }
  return out;
}
