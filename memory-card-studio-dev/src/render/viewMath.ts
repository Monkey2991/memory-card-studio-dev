/**
 * Matematica del visualizzatore 3D: telecamera orbitale, matrici e buffer di rendering.
 * Nessun accesso a WebGL o al DOM: tutto testabile in Node. Asse Z verso l'alto (come le mesh delle Fasi 3–5).
 */
import type { Mesh } from '../geometry/mesh.ts';

export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;
export type Bounds6 = readonly [number, number, number, number, number, number];
export type ViewName = 'iso' | 'alto' | 'fronte' | 'lato';

export const VIEW_LABELS: Readonly<Record<ViewName, string>> = { iso: 'Prospettica', alto: 'Dall\'alto', fronte: 'Frontale', lato: 'Laterale' };

const DEG = Math.PI / 180;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const normalize = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Prospettica, profondità WebGL −1…1, matrice per colonne. */
export function perspective(fovY: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

export function lookAt(eye: Vec3, target: Vec3, up: Vec3): Mat4 {
  const z = normalize(sub(eye, target));
  const x = normalize(cross(up, z));
  const y = cross(z, x);
  const m = new Float32Array(16);
  m[0] = x[0]; m[1] = y[0]; m[2] = z[0];
  m[4] = x[1]; m[5] = y[1]; m[6] = z[1];
  m[8] = x[2]; m[9] = y[2]; m[10] = z[2];
  m[12] = -dot(x, eye); m[13] = -dot(y, eye); m[14] = -dot(z, eye);
  m[15] = 1;
  return m;
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      o[c * 4 + r] = s;
    }
  }
  return o;
}

/** Proietta un punto con una matrice vista-proiezione; restituisce coordinate normalizzate (x, y, profondità). */
export function project(m: Mat4, p: Vec3): Vec3 | null {
  const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
  const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
  const z = m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!;
  const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
  if (w <= 1e-9) return null;
  return [x / w, y / w, z / w];
}

export const boundsCenter = (b: Bounds6): Vec3 => [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
export const boundsRadius = (b: Bounds6): number => Math.max(1, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);

const FOV = 40 * DEG;

/** Telecamera orbitale attorno a un punto, Z verso l'alto. Angoli in gradi. */
export class OrbitCamera {
  target: Vec3 = [0, 0, 0];
  distance = 200;
  /** Rotazione attorno a Z; 0 = si guarda da −Y verso +Y. */
  yaw = 0;
  /** Elevazione sul piano XY (90 = dall'alto). */
  pitch = 35;

  static readonly MIN_PITCH = -89;
  static readonly MAX_PITCH = 89.5;

  get position(): Vec3 {
    const yaw = this.yaw * DEG, pitch = this.pitch * DEG;
    const cp = Math.cos(pitch);
    return [
      this.target[0] + this.distance * cp * Math.sin(yaw),
      this.target[1] - this.distance * cp * Math.cos(yaw),
      this.target[2] + this.distance * Math.sin(pitch),
    ];
  }

  /** Direzione "su" dello schermo: Z, tranne quando si guarda dall'alto (allora è Y ruotato dallo yaw). */
  private get up(): Vec3 {
    if (this.pitch > 89 || this.pitch < -89) {
      const yaw = this.yaw * DEG;
      return [-Math.sin(yaw) * Math.sign(this.pitch), Math.cos(yaw) * Math.sign(this.pitch), 0];
    }
    return [0, 0, 1];
  }

  rotate(dxPx: number, dyPx: number): void {
    this.yaw -= dxPx * 0.4;
    this.pitch = clamp(this.pitch + dyPx * 0.4, OrbitCamera.MIN_PITCH, OrbitCamera.MAX_PITCH);
  }

  zoom(factor: number, minD = 5, maxD = 5000): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this.distance = clamp(this.distance * factor, minD, maxD);
  }

  /** Sposta il punto guardato nel piano dello schermo; `viewportH` in pixel. */
  pan(dxPx: number, dyPx: number, viewportH: number): void {
    const scale = (2 * this.distance * Math.tan(FOV / 2)) / Math.max(1, viewportH);
    const z = normalize(sub(this.position, this.target));
    const x = normalize(cross(this.up, z));
    const y = cross(z, x);
    for (let i = 0; i < 3; i++) this.target[i] = this.target[i]! - x[i]! * dxPx * scale + y[i]! * dyPx * scale;
  }

  setView(name: ViewName): void {
    const v: Record<ViewName, [number, number]> = { iso: [-30, 35], alto: [0, 90], fronte: [0, 0], lato: [90, 0] };
    [this.yaw, this.pitch] = v[name];
  }

  /** Inquadra l'insieme dei volumi (con un po' di margine) mantenendo la direzione di vista. */
  fit(b: Bounds6, aspect: number): void {
    this.target = boundsCenter(b);
    const r = boundsRadius(b);
    const fovX = 2 * Math.atan(Math.tan(FOV / 2) * Math.max(0.2, aspect));
    this.distance = clamp((r / Math.sin(Math.min(FOV, fovX) / 2)) * 1.05, 10, 5000);
  }

  viewProjection(aspect: number): Mat4 {
    const near = Math.max(0.5, this.distance / 100);
    const far = this.distance * 20 + 1000;
    return multiply(perspective(FOV, aspect, near, far), lookAt(this.position, this.target, this.up));
  }
}

// ---------------------------------------------------------------------------------------------
// Buffer di rendering

export interface RenderBuffers {
  /** Posizioni (x,y,z per vertice), non indicizzate: tre vertici per triangolo. */
  positions: Float32Array;
  /** Normali di faccia (ombreggiatura piatta, nitida sui bordi delle stampe 3D). */
  normals: Float32Array;
  vertexCount: number;
}

/** Espande una mesh indicizzata in triangoli con normale di faccia. Triangoli degeneri saltati. */
export function buildRenderBuffers(mesh: Mesh): RenderBuffers {
  const n = Math.floor(mesh.tri.length / 3);
  const positions = new Float32Array(n * 9);
  const normals = new Float32Array(n * 9);
  let out = 0;
  for (let t = 0; t < n; t++) {
    const ia = mesh.tri[t * 3]! * 3, ib = mesh.tri[t * 3 + 1]! * 3, ic = mesh.tri[t * 3 + 2]! * 3;
    const a: Vec3 = [mesh.pos[ia]!, mesh.pos[ia + 1]!, mesh.pos[ia + 2]!];
    const b: Vec3 = [mesh.pos[ib]!, mesh.pos[ib + 1]!, mesh.pos[ib + 2]!];
    const c: Vec3 = [mesh.pos[ic]!, mesh.pos[ic + 1]!, mesh.pos[ic + 2]!];
    const nrm = cross(sub(b, a), sub(c, a));
    const len = Math.hypot(nrm[0], nrm[1], nrm[2]);
    if (!(len > 0) || !Number.isFinite(len)) continue;
    const nn: Vec3 = [nrm[0] / len, nrm[1] / len, nrm[2] / len];
    for (const p of [a, b, c]) {
      positions.set(p, out);
      normals.set(nn, out);
      out += 3;
    }
  }
  return { positions: positions.subarray(0, out), normals: normals.subarray(0, out), vertexCount: out / 3 };
}

export function hexToRgb(hex: string): Vec3 {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return [0.6, 0.6, 0.6];
  const v = parseInt(m[1]!, 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
