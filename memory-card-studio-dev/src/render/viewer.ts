/**
 * Visualizzatore 3D interattivo in WebGL puro (nessuna libreria): disegna le mesh reali prodotte dai
 * moduli geometrici, le stesse che vengono esportate. Non conosce progetti o supporti: riceve elementi
 * (mesh + colore + gruppo) e li mostra.
 *
 * Gestione risorse: buffer e programma sono creati una volta e liberati in `dispose()`; il contesto perso
 * (tipico su mobile) viene ricostruito da `webglcontextrestored`.
 */
import type { Mesh } from '../geometry/mesh.ts';
import { type Bounds6, buildRenderBuffers, hexToRgb, OrbitCamera, type ViewName } from './viewMath.ts';

export interface ViewerItem {
  id: string;
  color: string;
  group: string;
  mesh: Mesh;
}

export interface ViewerScene {
  items: readonly ViewerItem[];
  bounds: Bounds6;
  /** Disegna il piatto di stampa 256 × 256 mm. */
  bed: boolean;
}

export interface ViewerStats {
  items: number;
  triangles: number;
  drawn: number;
  frames: number;
  contextLost: boolean;
}

const VERT = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform mat4 uVP;
varying vec3 vNormal;
varying vec3 vWorld;
void main() {
  vNormal = aNormal;
  vWorld = aPos;
  gl_Position = uVP * vec4(aPos, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec3 vNormal;
varying vec3 vWorld;
uniform vec3 uColor;
uniform vec3 uEye;
uniform float uUnlit;
uniform float uAlpha;
void main() {
  if (uUnlit > 0.5) { gl_FragColor = vec4(uColor, uAlpha); return; }
  vec3 n = normalize(vNormal);
  vec3 toEye = normalize(uEye - vWorld);
  if (dot(n, toEye) < 0.0) n = -n;
  vec3 key = normalize(vec3(0.35, -0.55, 0.75));
  vec3 fill = normalize(vec3(-0.6, 0.3, 0.4));
  float l = 0.32 + 0.38 * max(dot(n, toEye), 0.0) + 0.30 * max(dot(n, key), 0.0) + 0.12 * max(dot(n, fill), 0.0);
  gl_FragColor = vec4(uColor * min(l, 1.15), uAlpha);
}`;

interface GpuItem {
  item: ViewerItem;
  position: WebGLBuffer;
  normal: WebGLBuffer;
  count: number;
  rgb: [number, number, number];
}

export class Viewer {
  readonly camera = new OrbitCamera();
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private loc: { aPos: number; aNormal: number; uVP: WebGLUniformLocation | null; uColor: WebGLUniformLocation | null; uEye: WebGLUniformLocation | null; uUnlit: WebGLUniformLocation | null; uAlpha: WebGLUniformLocation | null } | null = null;
  private gpu: GpuItem[] = [];
  private bedBuffer: { fill: WebGLBuffer; lines: WebGLBuffer; fillCount: number; lineCount: number } | null = null;
  private groundLines: { buffer: WebGLBuffer; count: number } | null = null;
  private scene: ViewerScene | null = null;
  private hidden = new Set<string>();
  private raf = 0;
  private disposed = false;
  private frames = 0;
  private drawn = 0;
  private lost = false;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private panMode = false;
  private resizeObserver: ResizeObserver | null = null;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.initGl();
    this.bindEvents();
    this.camera.setView('iso');
  }

  /** Vero se WebGL è disponibile (altrimenti l'interfaccia mostra un messaggio al posto dell'anteprima). */
  get supported(): boolean {
    return this.gl !== null;
  }

  get stats(): ViewerStats {
    return {
      items: this.gpu.length,
      triangles: this.gpu.reduce((s, g) => s + g.count / 3, 0),
      drawn: this.drawn,
      frames: this.frames,
      contextLost: this.lost,
    };
  }

  // -- scena -------------------------------------------------------------------------------

  /** Sostituisce la scena. Con `refit` la telecamera inquadra tutto; altrimenti resta dov'è (modifiche successive). */
  setScene(scene: ViewerScene | null, refit: boolean): void {
    this.scene = scene;
    this.uploadScene();
    if (scene && refit) this.fit();
    this.requestRender();
  }

  setHiddenGroups(groups: ReadonlySet<string>): void {
    this.hidden = new Set(groups);
    this.requestRender();
  }

  setView(name: ViewName): void {
    this.camera.setView(name);
    this.fit();
    this.requestRender();
  }

  fit(): void {
    if (!this.scene) return;
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    const b = this.scene.bed ? ([0, 0, 0, 256, 256, 20] as const) : this.scene.bounds;
    this.camera.fit(b, w / h);
    this.requestRender();
  }

  // -- WebGL -------------------------------------------------------------------------------

  private initGl(): void {
    const gl = (this.canvas.getContext('webgl', { antialias: true, alpha: false }) ?? this.canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (!gl) return;
    this.gl = gl;
    const compile = (type: number, src: string): WebGLShader => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader non compilato: ${gl.getShaderInfoLog(sh) ?? ''}`);
      return sh;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Programma non collegato: ${gl.getProgramInfoLog(program) ?? ''}`);
    this.program = program;
    this.loc = {
      aPos: gl.getAttribLocation(program, 'aPos'),
      aNormal: gl.getAttribLocation(program, 'aNormal'),
      uVP: gl.getUniformLocation(program, 'uVP'),
      uColor: gl.getUniformLocation(program, 'uColor'),
      uEye: gl.getUniformLocation(program, 'uEye'),
      uUnlit: gl.getUniformLocation(program, 'uUnlit'),
      uAlpha: gl.getUniformLocation(program, 'uAlpha'),
    };
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.buildStaticGeometry();
  }

  private buffer(data: Float32Array): WebGLBuffer {
    const gl = this.gl!;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return b;
  }

  private buildStaticGeometry(): void {
    const S = 256;
    const z = -0.05;
    const fill = new Float32Array([0, 0, z, S, 0, z, S, S, z, 0, 0, z, S, S, z, 0, S, z]);
    const lines: number[] = [];
    for (let v = 0; v <= S; v += 32) lines.push(v, 0, z + 0.01, v, S, z + 0.01, 0, v, z + 0.01, S, v, z + 0.01);
    const l = new Float32Array(lines);
    this.bedBuffer = { fill: this.buffer(fill), lines: this.buffer(l), fillCount: 6, lineCount: l.length / 3 };
    const g: number[] = [];
    for (let v = -200; v <= 200; v += 20) g.push(v, -200, -0.05, v, 200, -0.05, -200, v, -0.05, 200, v, -0.05);
    const ga = new Float32Array(g);
    this.groundLines = { buffer: this.buffer(ga), count: ga.length / 3 };
  }

  private releaseScene(): void {
    const gl = this.gl;
    if (gl) for (const g of this.gpu) {
      gl.deleteBuffer(g.position);
      gl.deleteBuffer(g.normal);
    }
    this.gpu = [];
  }

  private uploadScene(): void {
    const gl = this.gl;
    this.releaseScene();
    if (!gl || !this.scene || this.lost) return;
    for (const item of this.scene.items) {
      const rb = buildRenderBuffers(item.mesh);
      if (rb.vertexCount === 0) continue;
      this.gpu.push({ item, position: this.buffer(rb.positions), normal: this.buffer(rb.normals), count: rb.vertexCount, rgb: hexToRgb(item.color) });
    }
  }

  requestRender(): void {
    if (this.disposed || this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.render();
    });
  }

  private resize(): boolean {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      return true;
    }
    return false;
  }

  private render(): void {
    const gl = this.gl, loc = this.loc;
    if (!gl || !loc || !this.program || this.disposed || this.lost) return;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const dark = this.canvas.dataset.theme === 'dark';
    gl.clearColor(dark ? 0.11 : 0.93, dark ? 0.115 : 0.925, dark ? 0.13 : 0.91, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    const aspect = this.canvas.width / this.canvas.height;
    gl.uniformMatrix4fv(loc.uVP, false, this.camera.viewProjection(aspect));
    gl.uniform3fv(loc.uEye, this.camera.position);
    gl.enableVertexAttribArray(loc.aPos);
    gl.disableVertexAttribArray(loc.aNormal);
    gl.vertexAttrib3f(loc.aNormal, 0, 0, 1);

    const drawFlat = (buf: WebGLBuffer, count: number, mode: number, rgb: [number, number, number], alpha: number) => {
      gl.uniform1f(loc.uUnlit, 1);
      gl.uniform3fv(loc.uColor, rgb);
      gl.uniform1f(loc.uAlpha, alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(mode, 0, count);
    };
    if (this.scene?.bed && this.bedBuffer) {
      drawFlat(this.bedBuffer.fill, this.bedBuffer.fillCount, gl.TRIANGLES, dark ? [0.2, 0.21, 0.23] : [0.82, 0.83, 0.82], 1);
      drawFlat(this.bedBuffer.lines, this.bedBuffer.lineCount, gl.LINES, dark ? [0.32, 0.33, 0.36] : [0.66, 0.68, 0.66], 1);
    } else if (this.groundLines) {
      drawFlat(this.groundLines.buffer, this.groundLines.count, gl.LINES, dark ? [0.2, 0.21, 0.23] : [0.8, 0.8, 0.78], 1);
    }

    gl.uniform1f(loc.uUnlit, 0);
    gl.uniform1f(loc.uAlpha, 1);
    gl.enableVertexAttribArray(loc.aNormal);
    let drawn = 0;
    for (const g of this.gpu) {
      if (this.hidden.has(g.item.group)) continue;
      gl.uniform3fv(loc.uColor, g.rgb);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.position);
      gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.normal);
      gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, g.count);
      drawn++;
    }
    this.drawn = drawn;
    this.frames++;
    this.canvas.dataset.frames = String(this.frames);
    this.canvas.dataset.drawn = String(drawn);
  }

  // -- interazione -------------------------------------------------------------------------

  private on<K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void {
    this.canvas.addEventListener(type, fn, opts);
    this.cleanups.push(() => this.canvas.removeEventListener(type, fn));
  }

  private bindEvents(): void {
    const c = this.canvas;
    c.style.touchAction = 'none';
    this.on('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.panMode = e.button === 2 || e.button === 1 || e.shiftKey;
    });
    this.on('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (this.pointers.size === 1) {
        const dx = cur.x - prev.x, dy = cur.y - prev.y;
        if (this.panMode) this.camera.pan(dx, dy, c.clientHeight);
        else this.camera.rotate(dx, dy);
      } else if (this.pointers.size === 2) {
        const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)![1];
        const before = Math.hypot(prev.x - other.x, prev.y - other.y);
        const after = Math.hypot(cur.x - other.x, cur.y - other.y);
        if (before > 0 && after > 0) this.camera.zoom(before / after);
        this.camera.pan((cur.x - prev.x) / 2, (cur.y - prev.y) / 2, c.clientHeight);
      }
      this.pointers.set(e.pointerId, cur);
      this.requestRender();
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
    };
    this.on('pointerup', up);
    this.on('pointercancel', up);
    this.on('contextmenu', (e) => e.preventDefault());
    this.on('wheel', (e) => {
      e.preventDefault();
      this.camera.zoom(Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0015));
      this.requestRender();
    }, { passive: false });
    this.on('dblclick', () => this.fit());
    const lostHandler = (e: Event) => {
      e.preventDefault();
      this.lost = true;
      this.gpu = [];
      this.bedBuffer = null;
      this.groundLines = null;
      this.canvas.dataset.contextLost = '1';
    };
    const restoredHandler = () => {
      this.lost = false;
      delete this.canvas.dataset.contextLost;
      this.initGl();
      this.uploadScene();
      this.requestRender();
    };
    c.addEventListener('webglcontextlost', lostHandler);
    c.addEventListener('webglcontextrestored', restoredHandler);
    this.cleanups.push(() => {
      c.removeEventListener('webglcontextlost', lostHandler);
      c.removeEventListener('webglcontextrestored', restoredHandler);
    });
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.requestRender());
      this.resizeObserver.observe(c);
    }
  }

  /** Libera buffer, programma, osservatori e listener. Il visualizzatore non è più utilizzabile. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    for (const fn of this.cleanups) fn();
    const gl = this.gl;
    if (gl) {
      this.releaseScene();
      if (this.bedBuffer) {
        gl.deleteBuffer(this.bedBuffer.fill);
        gl.deleteBuffer(this.bedBuffer.lines);
      }
      if (this.groundLines) gl.deleteBuffer(this.groundLines.buffer);
      if (this.program) gl.deleteProgram(this.program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.program = null;
    this.scene = null;
  }
}
