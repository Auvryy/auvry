import * as THREE from 'three';

import { stripFrag, stripVert } from './shaders';

/** What is printed in one frame of the roll. */
export type FrameArt =
  | { type: 'image'; src: string }
  | { type: 'card'; eyebrow?: string; title: string; sub?: string };

export const PITCH = 38; // mm from one frame to the next
export const FILM = 35; // mm across the strip
export const PICTURE = { w: 36, h: 24 };

export const CELL = { w: 1024, h: 683 }; // 3:2, like the 36 x 24 mm picture
const EDGE = { w: 1024, band: 40 }; // one band is 38 x 1.54 mm
const EDGE_FIRST = -3; // leader frames get "00" and "0"
const EDGE_EXTRA = 18; // printed frames after the last one with content

const SERIF = '"Instrument Serif", Georgia, serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

export interface World {
  scene: THREE.Scene;
  strip: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  uniforms: Record<string, THREE.IUniform>;
  /** One frame cut from the roll, to be lifted out and projected. */
  piece: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  pieceUniforms: Record<string, THREE.IUniform>;
  /** The screenshots as loaded, by url. */
  images: Map<string, HTMLImageElement>;
  /** Wraps the strip around a drum of this radius (mm). */
  setDrum(radius: number): void;
  dispose(): void;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  // screenshots read from the top, so a tall one keeps its top
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (img.naturalWidth - sw) / 2;
  const sy = (img.naturalHeight - sh) * 0.12;
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function spaced(ctx: CanvasRenderingContext2D, px: number) {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`;
}

/** A title card in the manner of an old intertitle: light letters on dark stock inside a double rule. */
export function drawCard(ctx: CanvasRenderingContext2D, art: Extract<FrameArt, { type: 'card' }>, x: number, y: number) {
  const { w, h } = CELL;
  ctx.save();
  ctx.translate(x, y);
  const bg = ctx.createRadialGradient(w / 2, h * 0.48, 40, w / 2, h / 2, w * 0.62);
  bg.addColorStop(0, '#221b15');
  bg.addColorStop(1, '#0e0b09');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(236, 224, 204, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, w - 80, h - 80);
  ctx.lineWidth = 1;
  ctx.strokeRect(50, 50, w - 100, h - 100);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const hasEyebrow = Boolean(art.eyebrow);
  const titleY = h * (hasEyebrow ? 0.52 : 0.48);

  if (art.eyebrow) {
    ctx.fillStyle = 'rgba(236, 224, 204, 0.72)';
    ctx.font = `500 22px ${MONO}`;
    spaced(ctx, 9);
    ctx.fillText(art.eyebrow.toUpperCase(), w / 2 + 4.5, h * 0.31);
  }

  spaced(ctx, 0);
  let size = 150;
  ctx.font = `400 ${size}px ${SERIF}`;
  while (ctx.measureText(art.title).width > w * 0.74 && size > 40) {
    size -= 4;
    ctx.font = `400 ${size}px ${SERIF}`;
  }
  ctx.fillStyle = '#f1e8d8';
  ctx.fillText(art.title, w / 2, titleY);

  // a short rule under the title
  ctx.fillStyle = 'rgba(236, 224, 204, 0.45)';
  ctx.fillRect(w / 2 - 36, titleY + size * 0.46, 72, 2);

  if (art.sub) {
    ctx.fillStyle = 'rgba(236, 224, 204, 0.66)';
    ctx.font = `400 21px ${MONO}`;
    spaced(ctx, 1);
    ctx.fillText(art.sub, w / 2, h * 0.76);
  }
  ctx.restore();
}

/** Edge printing: stock name and a bar code along the top, frame numbers along the bottom. */
function drawEdge(rows: number) {
  const canvas = document.createElement('canvas');
  canvas.width = EDGE.w;
  canvas.height = rows * EDGE.band * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'middle';
  const unit = EDGE.w / PITCH; // px per mm

  for (let r = 0; r < rows; r++) {
    const f = EDGE_FIRST + r;
    const top = r * EDGE.band * 2;
    const bottom = top + EDGE.band;

    ctx.font = `500 25px ${MONO}`;
    spaced(ctx, 3);
    ctx.fillText('AUVRY 200', 2.2 * unit, top + EDGE.band / 2 + 1);
    // bar code: widths from the frame number, always the same for the same frame
    let bx = 21 * unit;
    for (let b = 0; b < 18; b++) {
      const wide = ((f * 7 + b * 13 + (b * b) % 5) & 3) === 0;
      ctx.fillRect(bx, top + 8, wide ? 7 : 3, EDGE.band - 16);
      bx += wide ? 13 : 8;
    }

    if (f < -2) continue;
    const n = f < 0 ? '0'.repeat(-f) : String(f + 1);
    ctx.font = `500 27px ${MONO}`;
    spaced(ctx, 1);
    ctx.fillText(n, 3 * unit, bottom + EDGE.band / 2 + 1);
    // ▸ then the half-frame number
    const tx = 19.5 * unit;
    const cy = bottom + EDGE.band / 2;
    ctx.beginPath();
    ctx.moveTo(tx, cy - 9);
    ctx.lineTo(tx + 13, cy);
    ctx.lineTo(tx, cy + 9);
    ctx.closePath();
    ctx.fill();
    ctx.fillText(`${n}A`, tx + 22, cy + 1);
  }
  return canvas;
}

function stripGeometry(radius: number) {
  // a band wrapped around a drum whose front touches z = 0; it bends away from the viewer on both sides
  const segs = 480;
  const thetaMax = Math.min(1.5, 150 / radius);
  const pos = new Float32Array((segs + 1) * 2 * 3);
  const uv = new Float32Array((segs + 1) * 2 * 2);
  const index: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const theta = -thetaMax + (2 * thetaMax * i) / segs;
    const x = radius * Math.sin(theta);
    const z = radius * (Math.cos(theta) - 1);
    const u = radius * theta;
    for (let j = 0; j < 2; j++) {
      const k = i * 2 + j;
      pos.set([x, j === 0 ? -FILM / 2 : FILM / 2, z], k * 3);
      uv.set([u, j === 0 ? 0 : FILM], k * 2);
    }
    if (i < segs) {
      const a = i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Builds the roll: every frame's picture in one atlas, the edge printing, and the strip itself. */
export async function createWorld(
  arts: FrameArt[],
  cycle: number,
  maxTextureSize: number,
  onProgress: (done: number, total: number) => void,
): Promise<World> {
  const fonts = [`400 150px ${SERIF}`, `500 22px ${MONO}`, `400 21px ${MONO}`];
  const images = arts.filter((a): a is Extract<FrameArt, { type: 'image' }> => a.type === 'image');
  const total = images.length + 1;
  let done = 0;
  const tick = () => onProgress(++done, total);

  const [loaded] = await Promise.all([
    Promise.all(images.map((a) => loadImage(a.src).then((img) => (tick(), img)).catch(() => (tick(), null)))),
    Promise.all(fonts.map((f) => document.fonts.load(f))).then(tick),
  ]);
  const bySrc = new Map(images.map((a, i) => [a.src, loaded[i]]));

  const cols = 4;
  const rowsN = Math.ceil(arts.length / cols);
  const scale = Math.min(1, maxTextureSize / (CELL.w * cols));
  const atlas = document.createElement('canvas');
  atlas.width = CELL.w * cols;
  atlas.height = CELL.h * rowsN;
  const ctx = atlas.getContext('2d')!;
  ctx.fillStyle = '#16110d';
  ctx.fillRect(0, 0, atlas.width, atlas.height);
  arts.forEach((art, i) => {
    const x = (i % cols) * CELL.w;
    const y = Math.floor(i / cols) * CELL.h;
    if (art.type === 'card') drawCard(ctx, art, x, y);
    else {
      const img = bySrc.get(art.src);
      if (img) drawCover(ctx, img, x, y, CELL.w, CELL.h);
    }
  });
  let source: HTMLCanvasElement = atlas;
  if (scale < 1) {
    source = document.createElement('canvas');
    source.width = Math.floor(atlas.width * scale);
    source.height = Math.floor(atlas.height * scale);
    source.getContext('2d')!.drawImage(atlas, 0, 0, source.width, source.height);
  }

  const atlasTex = new THREE.CanvasTexture(source);
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  atlasTex.magFilter = THREE.LinearFilter;
  atlasTex.anisotropy = 4;
  atlasTex.generateMipmaps = true;

  const edgeRows = -EDGE_FIRST + arts.length + EDGE_EXTRA;
  const edgeTex = new THREE.CanvasTexture(drawEdge(edgeRows));
  edgeTex.minFilter = THREE.LinearMipmapLinearFilter;
  edgeTex.magFilter = THREE.LinearFilter;
  edgeTex.anisotropy = 4;

  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const uniforms: Record<string, THREE.IUniform> = {
    tAtlas: { value: atlasTex },
    uGrid: { value: new THREE.Vector2(cols, rowsN) },
    tEdge: { value: edgeTex },
    uEdgeRows: { value: edgeRows },
    uEdgeFirst: { value: EDGE_FIRST },
    uOffset: { value: 0 },
    uFrames: { value: arts.length },
    uCycle: { value: Math.max(1, cycle) },
    uActive: { value: 0 },
    uDevelop: { value: 0 },
    uMotion: { value: 1 },
    tPlay: { value: blank },
    uPlayFrame: { value: -1 },
    uPlayMix: { value: 0 },
    uPlayClear: { value: 0 },
    uPlayCrop: { value: new THREE.Vector4(1, 1, 0, 0) },
    uCut: { value: -1 },
    uCutAmt: { value: 0 },
    uOnly: { value: -1 },
    uLit: { value: 0 },
    uDim: { value: 0 },
    uLeader: { value: new THREE.Vector3(0, 0, 0) },
    uFogFrom: { value: 1e9 },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: stripVert,
    fragmentShader: stripFrag,
    uniforms,
    side: THREE.DoubleSide,
    blending: THREE.NoBlending,
    depthWrite: false,
    depthTest: false,
  });

  const scene = new THREE.Scene();
  const strip = new THREE.Mesh(stripGeometry(80), material);
  strip.frustumCulled = false;
  scene.add(strip);

  // the piece: a flat frame, 38 x 35 mm, drawn with the same film but its own settings
  const pieceUniforms: Record<string, THREE.IUniform> = {};
  for (const [k, u] of Object.entries(uniforms)) {
    const v = u.value as { clone?: () => unknown };
    pieceUniforms[k] = { value: v && typeof v === 'object' && !(v instanceof THREE.Texture) && v.clone ? v.clone() : u.value };
  }
  pieceUniforms.uOffset.value = 0;
  pieceUniforms.uOnly.value = 0;
  const pieceGeo = new THREE.PlaneGeometry(PITCH, FILM, 1, 1);
  const puv = pieceGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < puv.count; i++) puv.setXY(i, (puv.getX(i) - 0.5) * PITCH, puv.getY(i) * FILM);
  const pieceMat = new THREE.ShaderMaterial({
    vertexShader: stripVert,
    fragmentShader: stripFrag,
    uniforms: pieceUniforms,
    side: THREE.DoubleSide,
    transparent: true,
    // the shader writes premultiplied colour
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    depthTest: false,
  });
  const piece = new THREE.Mesh(pieceGeo, pieceMat);
  piece.renderOrder = 1;
  piece.frustumCulled = false;
  piece.visible = false;
  scene.add(piece);

  const imagesBySrc = new Map<string, HTMLImageElement>();
  bySrc.forEach((img, src) => img && imagesBySrc.set(src, img));

  let radius = 80;
  return {
    scene,
    strip,
    uniforms,
    piece,
    pieceUniforms,
    images: imagesBySrc,
    setDrum(r: number) {
      if (Math.abs(r - radius) < 0.01) return;
      radius = r;
      strip.geometry.dispose();
      strip.geometry = stripGeometry(r);
    },
    dispose() {
      strip.geometry.dispose();
      material.dispose();
      pieceGeo.dispose();
      pieceMat.dispose();
      blank.dispose();
      atlasTex.dispose();
      edgeTex.dispose();
    },
  };
}
