import * as THREE from 'three';
import type { FlashFrame } from '../content';

// Unified 35mm widescreen strip metrics (mm) shared identically by the canister leader
// and the continuous running film roll so handoff is mathematically seamless.
export const PITCH = 46.0; // mm from one frame center to the next
export const FILM_H = 35.0; // mm strip width
export const PIC_W = 42.67; // 16:9 widescreen aperture width (24 * 16/9)
export const PIC_H = 24.0; // picture aperture height
export const FRAME_COUNT = 11; // 0 = Hero ("Andy Sarne"), 1..10 = frame-10..frame-01

const GRID_COLS = 4;
const GRID_ROWS = 3;
const EDGE_BAND_H = 40;
const EDGE_W = 1024;
const EDGE_FIRST = -2;
const EDGE_EXTRA = 10;

export interface UvRect {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

export interface StripAtlasResources {
  atlasTex: THREE.CanvasTexture;
  edgeTex: THREE.CanvasTexture;
  grid: THREE.Vector2;
  edgeRows: number;
  edgeFirst: number;
  /**
   * Re-paint Cell 0 (Hero landing frame) using an EXACT 16:9 world UV aperture crop
   * (`apertureRectUv`) so `sw / sh === cellW / cellH` on every viewport (zero stretch!),
   * including the rest-state Hero eclipse/halo optical circles matching `worldFrag`.
   */
  updateHeroCell(
    worldImg: HTMLImageElement,
    apertureRectUv: UvRect,
    heroCenterUv: { u: number; v: number },
    heroSpanUv: { du: number; dv: number },
    worldAspect: number,
    titleCanvas: HTMLCanvasElement,
    titleRectUv: UvRect,
  ): void;
  dispose(): void;
}

function drawCoverGray(
  g: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const scale = Math.max(dw / img.naturalWidth, dh / img.naturalHeight);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (img.naturalWidth - sw) * 0.5;
  const sy = (img.naturalHeight - sh) * 0.5;
  g.save();
  g.filter = 'grayscale(92%) contrast(1.04)';
  g.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  g.restore();
}

function drawSingleWord(
  g: CanvasRenderingContext2D,
  frame: FlashFrame,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const padX = dw * 0.085;
  const size = Math.round(Math.min(dw * 0.068, 72));
  const y = dy + dh * frame.yFrac;
  let x = dx + dw * 0.5;

  g.save();
  g.textBaseline = 'middle';
  if (frame.align === 'left') {
    g.textAlign = 'left';
    x = dx + padX;
  } else if (frame.align === 'right') {
    g.textAlign = 'right';
    x = dx + dw - padX;
  } else {
    g.textAlign = 'center';
  }
  g.shadowColor = 'rgba(10, 10, 12, 0.78)';
  g.shadowBlur = Math.round(size * 0.36);
  g.font = `400 ${size}px "Instrument Serif", Georgia, serif`;
  g.fillStyle = '#F5F5F2';
  g.fillText(frame.word, x, y);
  g.restore();
}

function drawMonochromeEdge(rows: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = EDGE_W;
  canvas.height = rows * EDGE_BAND_H * 2;
  const g = canvas.getContext('2d')!;
  const unit = EDGE_W / PITCH;

  g.fillStyle = '#D8D8D2';
  g.textBaseline = 'middle';

  for (let r = 0; r < rows; r++) {
    const f = EDGE_FIRST + r;
    const top = r * EDGE_BAND_H * 2;
    const bot = top + EDGE_BAND_H;

    g.font = `500 22px "Geist Mono", ui-monospace, monospace`;
    g.fillText('AUVRY 400', 2.4 * unit, top + EDGE_BAND_H * 0.5 + 1);

    let bx = 26 * unit;
    for (let b = 0; b < 14; b++) {
      const wide = ((Math.abs(f) * 7 + b * 13 + ((b * b) % 5)) & 3) === 0;
      g.fillRect(bx, top + 10, wide ? 6 : 2.5, EDGE_BAND_H - 20);
      bx += wide ? 11 : 7;
    }

    const displayNum = f >= 0 && f < FRAME_COUNT ? FRAME_COUNT - f : f;
    g.font = `500 23px "Geist Mono", ui-monospace, monospace`;
    g.textAlign = 'center';
    g.fillText(String(displayNum), 23 * unit, bot + EDGE_BAND_H * 0.5 + 1);
    g.fillText(`${displayNum}A`, 39 * unit, bot + EDGE_BAND_H * 0.5 + 1);
    g.textAlign = 'left';
  }
  return canvas;
}

/**
 * Build the 4x3 film strip texture atlas.
 * Indexing matches film exiting rightward (+x) from a canister on the left:
 *   Cell 10 = frame-01 (exits first behind leader tongue)
 *   ...
 *   Cell 1  = frame-10
 *   Cell 0  = Hero ("Andy Sarne" exact 16:9 aspect-locked crop of world-canvas.jpg)
 */
export function buildStripAtlas(
  frames: FlashFrame[],
  frameImgs: HTMLImageElement[],
  maxTextureSize: number,
  maxAniso: number,
): StripAtlasResources {
  const targetAtlasW = Math.min(4096, Math.max(2048, maxTextureSize));
  const cellW = Math.floor(targetAtlasW / GRID_COLS);
  const cellH = Math.round((cellW * 9) / 16);

  const atlas = document.createElement('canvas');
  atlas.width = cellW * GRID_COLS;
  atlas.height = cellH * GRID_ROWS;
  const g = atlas.getContext('2d')!;
  g.fillStyle = '#0B0C0E';
  g.fillRect(0, 0, atlas.width, atlas.height);

  for (let i = 0; i < frames.length; i++) {
    const cellIdx = frames.length - i;
    const col = cellIdx % GRID_COLS;
    const row = Math.floor(cellIdx / GRID_COLS);
    const dx = col * cellW;
    const dy = row * cellH;
    const img = frameImgs[i];
    if (img) {
      drawCoverGray(g, img, dx, dy, cellW, cellH);
      drawSingleWord(g, frames[i], dx, dy, cellW, cellH);
    }
  }

  const atlasTex = new THREE.CanvasTexture(atlas);
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  atlasTex.magFilter = THREE.LinearFilter;
  atlasTex.anisotropy = Math.min(8, maxAniso);
  atlasTex.generateMipmaps = true;
  atlasTex.needsUpdate = true;

  const edgeRows = -EDGE_FIRST + FRAME_COUNT + EDGE_EXTRA;
  const edgeTex = new THREE.CanvasTexture(drawMonochromeEdge(edgeRows));
  edgeTex.minFilter = THREE.LinearMipmapLinearFilter;
  edgeTex.magFilter = THREE.LinearFilter;
  edgeTex.anisotropy = Math.min(4, maxAniso);
  edgeTex.needsUpdate = true;

  const updateHeroCell = (
    worldImg: HTMLImageElement,
    apertureRectUv: UvRect,
    heroCenterUv: { u: number; v: number },
    heroSpanUv: { du: number; dv: number },
    worldAspect: number,
    titleCanvas: HTMLCanvasElement,
    titleRectUv: UvRect,
  ) => {
    const iw = worldImg.naturalWidth;
    const ih = worldImg.naturalHeight;

    // Exact 16:9 world aperture crop (zero aspect distortion on any screen ratio!)
    const uSpan = Math.max(0.0001, apertureRectUv.maxU - apertureRectUv.minU);
    const vSpan = Math.max(0.0001, apertureRectUv.maxV - apertureRectUv.minV);

    const sx = Math.max(0, Math.min(iw - 1, apertureRectUv.minU * iw));
    const sy = Math.max(0, Math.min(ih - 1, (1 - apertureRectUv.maxV) * ih));
    const sw = Math.max(1, Math.min(iw - sx, uSpan * iw));
    const sh = Math.max(1, Math.min(ih - sy, vSpan * ih));

    g.save();
    g.beginPath();
    g.rect(0, 0, cellW, cellH);
    g.clip();

    g.fillStyle = '#0A0A0C';
    g.fillRect(0, 0, cellW, cellH);
    g.drawImage(worldImg, sx, sy, sw, sh, 0, 0, cellW, cellH);

    // Paint rest-state Hero eclipse/halo circles matching worldFrag exactly (pointer = 0,0)
    const uvToCell = (u: number, v: number) => ({
      x: ((u - apertureRectUv.minU) / uSpan) * cellW,
      y: ((apertureRectUv.maxV - v) / vSpan) * cellH,
    });
    const heroUnit = Math.min(heroSpanUv.dv, heroSpanUv.du * worldAspect);
    const pxPerWorldV = cellH / vSpan;

    // 1) Matte charcoal eclipse disc
    const darkPos = uvToCell(
      heroCenterUv.u - 0.075 * heroSpanUv.du,
      heroCenterUv.v + 0.02 * heroSpanUv.dv,
    );
    const darkR = heroUnit * 0.43 * pxPerWorldV;
    const dGrad = g.createRadialGradient(darkPos.x, darkPos.y, darkR * 0.90, darkPos.x, darkPos.y, darkR * 1.04);
    dGrad.addColorStop(0, 'rgba(9, 9, 11, 0.56)');
    dGrad.addColorStop(1, 'rgba(9, 9, 11, 0)');
    g.fillStyle = dGrad;
    g.beginPath();
    g.arc(darkPos.x, darkPos.y, darkR * 1.04, 0, Math.PI * 2);
    g.fill();

    // Whisper-thin silver ring
    g.strokeStyle = 'rgba(194, 199, 209, 0.14)';
    g.lineWidth = Math.max(1.2, darkR * 0.008);
    g.beginPath();
    g.arc(darkPos.x, darkPos.y, darkR * 1.005, 0, Math.PI * 2);
    g.stroke();

    // 2) Luminous misty silver-white circle
    const lightPos = uvToCell(
      heroCenterUv.u - 0.24 * heroSpanUv.du,
      heroCenterUv.v - 0.19 * heroSpanUv.dv,
    );
    const lightR = heroUnit * 0.31 * pxPerWorldV;
    const lGrad = g.createRadialGradient(lightPos.x, lightPos.y, lightR * 0.1, lightPos.x, lightPos.y, lightR * 1.15);
    lGrad.addColorStop(0, 'rgba(176, 181, 190, 0.16)');
    lGrad.addColorStop(0.75, 'rgba(176, 181, 190, 0.11)');
    lGrad.addColorStop(1, 'rgba(176, 181, 190, 0)');
    g.fillStyle = lGrad;
    g.beginPath();
    g.arc(lightPos.x, lightPos.y, lightR * 1.15, 0, Math.PI * 2);
    g.fill();

    g.strokeStyle = 'rgba(214, 217, 224, 0.11)';
    g.lineWidth = Math.max(1.0, lightR * 0.009);
    g.beginPath();
    g.arc(lightPos.x, lightPos.y, lightR * 0.97, 0, Math.PI * 2);
    g.stroke();

    // Composite Andy Sarne at the exact aperture-relative coordinates inside Cell 0
    const tx = ((titleRectUv.minU - apertureRectUv.minU) / uSpan) * cellW;
    const ty = ((apertureRectUv.maxV - titleRectUv.maxV) / vSpan) * cellH;
    const tw = ((titleRectUv.maxU - titleRectUv.minU) / uSpan) * cellW;
    const th = ((titleRectUv.maxV - titleRectUv.minV) / vSpan) * cellH;
    g.drawImage(titleCanvas, tx, ty, tw, th);

    g.restore();
    atlasTex.needsUpdate = true;
  };

  return {
    atlasTex,
    edgeTex,
    grid: new THREE.Vector2(GRID_COLS, GRID_ROWS),
    edgeRows,
    edgeFirst: EDGE_FIRST,
    updateHeroCell,
    dispose() {
      atlasTex.dispose();
      edgeTex.dispose();
    },
  };
}
