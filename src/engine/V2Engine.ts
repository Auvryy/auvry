import * as THREE from 'three';
import { createCanister, type Canister } from './canister';
import { AlterCorridor, type CorridorLayerSource } from './corridor';
import {
  compositeFrag,
  fullscreenVert,
  layerFrag,
  stripFrag,
  stripVert,
  titlePlateFrag,
  worldFrag,
  worldVert,
} from './shaders';
import {
  buildStripAtlas,
  FILM_H,
  FRAME_COUNT,
  PIC_H,
  PIC_W,
  PITCH,
  type StripAtlasResources,
} from './stripAtlas';
import type { Sound } from './sound';
import type { FlashFrame, WorldLayerId } from '../content';

THREE.ColorManagement.enabled = false;

export type EnginePhase = 'loading' | 'hold' | 'thread' | 'reel' | 'live';

/** Real layout coordinates in CSS pixels measured from the DOM so every darkroom layer locks 1:1. */
export interface WorldLayoutMetrics {
  aboutCenterX: number;
  aboutCenterY: number;
  workStartX: number;
  workTopY: number;
  workShiftX: number;
  contactCenterX: number;
  contactCenterY: number;
}

export interface V2EngineOptions {
  reducedMotion: boolean;
  frames: FlashFrame[];
  worldUrl: string;
  layerUrls: Record<WorldLayerId, string>;
  author: string;
  sound: Sound;
  onProgress: (fraction: number) => void;
  onPhaseChange: (phase: EnginePhase) => void;
  onHold: (progress: number) => void;
}

interface PlacedLayer {
  id: WorldLayerId;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  tex: THREE.Texture;
  imgAspect: number;
  baseX: number;
  baseY: number;
  z: number;
  shiftX: number;
  shiftY: number;
}

const HOLD_TIME = 1.05;
const THREAD_TIME = 0.56;
const REEL_STEP_DURS = [0.34, 0.30, 0.30, 0.32, 0.34, 0.36, 0.38, 0.42, 0.48, 0.54];
const REEL_FINAL_HOLD = 0.16;
const COLOR_WAVE_DURATION = 0.92;
const PX_PER_UNIT = 10;
const PLATE_W = 1400;
const PLATE_H = 660;
const ASCII_GLYPHS = ' .:-=+*~/\\#%@01X';

const ZERO_V2 = new THREE.Vector2(0, 0);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function buildAsciiAtlasTexture(): THREE.CanvasTexture {
  const cell = 64;
  const count = ASCII_GLYPHS.length;
  const c = document.createElement('canvas');
  c.width = cell * count;
  c.height = cell;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#FFFFFF';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `500 46px "Geist Mono", ui-monospace, monospace`;

  for (let i = 0; i < count; i++) {
    g.fillText(ASCII_GLYPHS[i], i * cell + cell * 0.5, cell * 0.52);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function renderTitlePlateCanvas(author: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = PLATE_W;
  c.height = PLATE_H;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, PLATE_W, PLATE_H);

  const parts = author.split(' ');
  const first = parts[0] ?? author;
  const last = parts.slice(1).join(' ');

  g.textAlign = 'right';
  g.textBaseline = 'alphabetic';

  const padR = 64;
  const mainSize = 310;

  g.font = `400 ${mainSize}px "Instrument Serif", Georgia, serif`;
  g.fillStyle = '#F5F5F2';
  g.fillText(first, PLATE_W - padR, 290);

  if (last) {
    g.font = `italic 400 ${Math.round(mainSize * 0.96)}px "Instrument Serif", Georgia, serif`;
    g.fillStyle = '#ECECE8';
    g.fillText(last, PLATE_W - padR, 560);
  }

  return c;
}

export class V2Engine {
  private canvas: HTMLCanvasElement;
  private opts: V2EngineOptions;
  private renderer: THREE.WebGLRenderer;
  private rt: THREE.WebGLRenderTarget;
  private heroRT: THREE.WebGLRenderTarget;
  private compositeScene = new THREE.Scene();
  private compositeMat: THREE.ShaderMaterial;
  private quadGeo = new THREE.PlaneGeometry(2, 2);
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private canCam = new THREE.PerspectiveCamera(26, 1, 0.5, 4000);
  private canister: Canister | null = null;
  private atlas: StripAtlasResources | null = null;
  private asciiTex: THREE.CanvasTexture | null = null;

  private reelScene = new THREE.Scene();
  private reelCam = new THREE.PerspectiveCamera(26, 1, 0.5, 4000);
  private reelMat: THREE.ShaderMaterial | null = null;
  private reelStrip: THREE.Mesh | null = null;

  private worldScene = new THREE.Scene();
  private worldCam = new THREE.OrthographicCamera(-72, 72, 45, -45, 0.1, 200);
  private heroCaptureCam = new THREE.OrthographicCamera(-80, 80, 45, -45, 0.1, 200);
  private worldMat: THREE.ShaderMaterial | null = null;
  private worldPlane: THREE.Mesh | null = null;
  private worldTex: THREE.Texture | null = null;
  private titleTex: THREE.CanvasTexture | null = null;
  private titleMesh: THREE.Mesh | null = null;
  private titleMat: THREE.ShaderMaterial | null = null;
  private placedLayers = new Map<WorldLayerId, PlacedLayer>();
  private corridor = new AlterCorridor();
  private alterActive = false;
  private alterT = 0;
  private alterFrom = 0;
  private alterStart = 0;

  // Shared uniforms across world, layers, title, and composite — Color Mode ON by default!
  private uResShared = { value: new THREE.Vector2(1, 1) };
  private uPxShared = { value: 1 };
  private uTimeShared = { value: 0 };
  private uMotionShared = { value: 1 };
  private uPointerUvShared = { value: new THREE.Vector2(0.5, 0.5) };
  private uColorOrigin = { value: new THREE.Vector2(0.5, 0.5) };
  private uColorRadius = { value: 4.0 };
  private uColorFrom = { value: 1 };
  private uColorTo = { value: 1 };
  private uWaveEdge = { value: 0 };
  private uColorOnShared = { value: 1.0 };

  private colorActive = true;
  private colorAnimating = false;
  private colorWaveStart = 0;
  private colorWaveMaxR = 2.5;

  private layoutMetrics: WorldLayoutMetrics = {
    aboutCenterX: 400,
    aboutCenterY: 1350,
    workStartX: 600,
    workTopY: 1850,
    workShiftX: 2400,
    contactCenterX: 3300,
    contactCenterY: 2700,
  };

  private phase: EnginePhase = 'loading';
  private viewW = 1;
  private viewH = 1;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private resizeObserver: ResizeObserver;

  private holdShown = 0;
  private holding = false;
  private holdP = 0;
  private threadStart = 0;
  private threadStartCam = new THREE.Vector3();
  private threadStartRot = new THREE.Euler();
  private threadStartLen = 42;

  private reelStart = 0;
  private reelSchedule: { start: number; end: number; frame: number }[] = [];
  private reelTotalDur = 3.94;
  private reelLastClickedFrame = 99;
  private rollDist = 140;
  private fullBleedDist = 60;

  private camPxX = 0;
  private camPxY = 0;
  private pointer = new THREE.Vector2(0, 0);
  private pointerSmooth = new THREE.Vector2(0, 0);
  private pointerIn = false;

  constructor(canvas: HTMLCanvasElement, opts: V2EngineOptions) {
    this.canvas = canvas;
    this.opts = opts;
    this.uMotionShared.value = opts.reducedMotion ? 0 : 1;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x0a0a0c, 1);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.HalfFloatType,
    });

    this.heroRT = new THREE.WebGLRenderTarget(1280, 720, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.HalfFloatType,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: fullscreenVert,
      fragmentShader: compositeFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: this.rt.texture },
        tAscii: { value: null },
        uAsciiCount: { value: 0 },
        uRes: this.uResShared,
        uPx: this.uPxShared,
        uTime: this.uTimeShared,
        uExposure: { value: 0 },
        uMotion: this.uMotionShared,
        uMode: { value: 0 },
        uVelVec: { value: new THREE.Vector2(0, 0) },
        uLampC: { value: new THREE.Vector2(0.5, 0.52) },
        uPointerUv: this.uPointerUvShared,
        uColorOrigin: this.uColorOrigin,
        uColorRadius: this.uColorRadius,
        uColorFrom: this.uColorFrom,
        uColorTo: this.uColorTo,
        uWaveEdge: this.uWaveEdge,
      },
    });
    this.compositeScene.add(new THREE.Mesh(this.quadGeo, this.compositeMat));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    let acc = 0;
    this.reelSchedule = REEL_STEP_DURS.map((dur, i) => {
      const entry = { start: acc, end: acc + dur, frame: FRAME_COUNT - 1 - i };
      acc += dur;
      return entry;
    });
    this.reelSchedule.push({ start: acc, end: acc + REEL_FINAL_HOLD, frame: 0 });
    this.reelTotalDur = acc + REEL_FINAL_HOLD;

    this.resize();
  }

  private setPhase(next: EnginePhase) {
    if (this.phase === next) return;
    this.phase = next;
    this.opts.onPhaseChange(next);
  }

  triggerColorWave(clientX: number, clientY: number, nextColor: boolean) {
    const ux = clamp01(clientX / Math.max(1, this.viewW));
    const uy = clamp01(1 - clientY / Math.max(1, this.viewH));
    const aspect = this.viewW / Math.max(1, this.viewH);

    const corners: [number, number][] = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    let maxR = 1.0;
    for (const [cx, cy] of corners) {
      const d = Math.hypot((cx - ux) * aspect, cy - uy);
      if (d > maxR) maxR = d;
    }

    this.colorActive = nextColor;
    this.uColorOnShared.value = nextColor ? 1.0 : 0.0;
    this.uColorOrigin.value.set(ux, uy);
    this.colorWaveMaxR = maxR + 0.12;

    if (this.opts.reducedMotion) {
      this.uColorFrom.value = nextColor ? 1 : 0;
      this.uColorTo.value = nextColor ? 1 : 0;
      this.uColorRadius.value = this.colorWaveMaxR;
      this.uWaveEdge.value = 0;
      this.colorAnimating = false;
      return;
    }

    this.uColorFrom.value = nextColor ? 0 : 1;
    this.uColorTo.value = nextColor ? 1 : 0;
    this.uColorRadius.value = 0;
    this.uWaveEdge.value = 1;
    this.colorWaveStart = performance.now() / 1000;
    this.colorAnimating = true;
  }

  async load() {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const layerEntries = Object.entries(this.opts.layerUrls) as [WorldLayerId, string][];
    const total = this.opts.frames.length + 1 + layerEntries.length;
    let done = 0;
    const bump = () => {
      done += 1;
      this.opts.onProgress(done / total);
    };

    const [frameImgs, worldImg, layerImgs] = await Promise.all([
      Promise.all(
        this.opts.frames.map((f) =>
          loadImage(f.src).then((img) => {
            bump();
            return img;
          }),
        ),
      ),
      loadImage(this.opts.worldUrl).then((img) => {
        bump();
        return img;
      }),
      Promise.all(
        layerEntries.map(([id, url]) =>
          loadImage(url).then((img) => {
            bump();
            return [id, img] as const;
          }),
        ),
      ),
    ]);

    const maxTex = this.renderer.capabilities.maxTextureSize;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.atlas = buildStripAtlas(this.opts.frames, frameImgs, maxTex, maxAniso);
    this.asciiTex = buildAsciiAtlasTexture();
    this.compositeMat.uniforms.tAscii.value = this.asciiTex;
    this.compositeMat.uniforms.uAsciiCount.value = ASCII_GLYPHS.length;

    this.worldTex = new THREE.Texture(worldImg);
    this.worldTex.wrapS = THREE.MirroredRepeatWrapping;
    this.worldTex.wrapT = THREE.MirroredRepeatWrapping;
    this.worldTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.worldTex.magFilter = THREE.LinearFilter;
    this.worldTex.anisotropy = Math.min(8, maxAniso);
    this.worldTex.generateMipmaps = true;
    this.worldTex.needsUpdate = true;

    this.titleTex = new THREE.CanvasTexture(renderTitlePlateCanvas(this.opts.author));
    this.titleTex.minFilter = THREE.LinearFilter;
    this.titleTex.magFilter = THREE.LinearFilter;
    this.titleTex.generateMipmaps = false;
    this.titleTex.needsUpdate = true;

    this.buildWorldScene(layerImgs, maxAniso);
    this.buildReelScene();

    this.canister = createCanister(this.atlas);
    this.resize();

    this.renderer.compile(this.canister.scene, this.canCam);
    this.renderer.compile(this.reelScene, this.reelCam);
    this.renderer.compile(this.worldScene, this.worldCam);
    this.renderer.compile(this.compositeScene, this.quadCam);

    this.captureHeroFrame();

    this.holdShown = performance.now() / 1000;
    this.holdP = 0;
    this.setPhase('hold');
  }

  private buildReelScene() {
    if (!this.atlas) return;
    this.reelScene.clear();

    const stripW = 360;
    const geo = new THREE.PlaneGeometry(stripW, FILM_H, 1, 1);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (uv.getX(i) - 0.5) * stripW, uv.getY(i) * FILM_H);
    }

    this.reelMat = new THREE.ShaderMaterial({
      vertexShader: stripVert,
      fragmentShader: stripFrag,
      uniforms: {
        tAtlas: { value: this.atlas.atlasTex },
        tHeroFrame: { value: this.heroRT.texture },
        uUseHeroTex: { value: 1.0 },
        uGrid: { value: this.atlas.grid },
        tEdge: { value: this.atlas.edgeTex },
        uEdgeRows: { value: this.atlas.edgeRows },
        uEdgeFirst: { value: this.atlas.edgeFirst },
        uOffset: { value: FRAME_COUNT - 0.5 },
        uFrames: { value: FRAME_COUNT },
        uFogFrom: { value: FRAME_COUNT },
        uLeader: { value: new THREE.Vector3(0, 0, 0) },
        uLit: { value: 0.0 },
        uTime: { value: 0 },
        uColorOn: this.uColorOnShared,
      },
      side: THREE.DoubleSide,
      transparent: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      depthWrite: false,
      depthTest: false,
    });

    this.reelStrip = new THREE.Mesh(geo, this.reelMat);
    this.reelStrip.frustumCulled = false;
    this.reelScene.add(this.reelStrip);
  }

  private buildWorldScene(layerImgs: readonly (readonly [WorldLayerId, HTMLImageElement])[], maxAniso: number) {
    this.worldScene.clear();
    this.placedLayers.clear();

    const baseW = 2200;
    const baseH = 1800;
    const baseGeo = new THREE.PlaneGeometry(baseW, baseH, 1, 1);
    this.worldMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: worldFrag,
      uniforms: {
        tWorld: { value: this.worldTex },
        uTile: { value: new THREE.Vector2(5.4, 4.8) },
        uRes: this.uResShared,
        uColorOrigin: this.uColorOrigin,
        uColorRadius: this.uColorRadius,
        uColorFrom: this.uColorFrom,
        uColorTo: this.uColorTo,
      },
      depthWrite: false,
      depthTest: false,
    });
    this.worldPlane = new THREE.Mesh(baseGeo, this.worldMat);
    this.worldPlane.position.set(360, -280, 0);
    this.worldPlane.renderOrder = 0;
    this.worldScene.add(this.worldPlane);

    // Curated 8 darkroom collage elements with ASCII-magic shader pockets & lively zero-orange color grades
    const layerConfig: Record<
      WorldLayerId,
      {
        z: number;
        opacity: number;
        boost: number;
        shiftX: number;
        shiftY: number;
        order: number;
        shadow: number;
        mid: number;
        hi: number;
      }
    > = {
      heroEclipse: {
        z: 0.2, opacity: 0.94, boost: 1.0, shiftX: 1.6, shiftY: 1.0, order: 1,
        shadow: 0x0b1228, mid: 0x182a58, hi: 0x304f92,
      },
      heroMoon: {
        z: 0.4, opacity: 0.88, boost: 1.06, shiftX: -2.0, shiftY: -1.2, order: 2,
        shadow: 0x4b6a9e, mid: 0x9ec0ec, hi: 0xf0f6ff,
      },
      heroFern: {
        z: 0.6, opacity: 0.82, boost: 1.0, shiftX: 2.4, shiftY: 1.4, order: 3,
        shadow: 0x144a32, mid: 0x36b572, hi: 0xa4f4c2,
      },
      aboutTornStrip: {
        z: 0.2, opacity: 0.46, boost: 1.0, shiftX: -1.5, shiftY: 0.8, order: 4,
        shadow: 0x141d3c, mid: 0x3e5494, hi: 0x9cb4e8,
      },
      aboutLeafPlate: {
        z: 0.3, opacity: 0.44, boost: 1.0, shiftX: -1.7, shiftY: -0.9, order: 5,
        shadow: 0x261d3e, mid: 0x7c5ca8, hi: 0xd8c6f2,
      },
      workBlossom: {
        z: 0.3, opacity: 0.56, boost: 1.04, shiftX: 1.8, shiftY: 1.0, order: 6,
        shadow: 0x162b58, mid: 0x529ae8, hi: 0xdcf0ff,
      },
      workMoth: {
        z: 0.3, opacity: 0.60, boost: 1.02, shiftX: -1.8, shiftY: 1.0, order: 7,
        shadow: 0x481632, mid: 0xd8568e, hi: 0xffc6de,
      },
      contactOpOrb: {
        z: 0.3, opacity: 0.30, boost: 1.0, shiftX: 1.6, shiftY: 0.9, order: 8,
        shadow: 0x262458, mid: 0x8088e6, hi: 0xd8dcff,
      },
    };

    for (const [id, img] of layerImgs) {
      const cfg = layerConfig[id];
      const tex = new THREE.Texture(img);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = Math.min(4, maxAniso);
      tex.generateMipmaps = true;
      tex.needsUpdate = true;

      const mat = new THREE.ShaderMaterial({
        vertexShader: worldVert,
        fragmentShader: layerFrag,
        uniforms: {
          tLayer: { value: tex },
          tAscii: { value: this.asciiTex },
          uAsciiCount: { value: ASCII_GLYPHS.length },
          uOpacity: { value: cfg.opacity },
          uBoost: { value: cfg.boost },
          uShadowColor: { value: new THREE.Color(cfg.shadow) },
          uMidColor: { value: new THREE.Color(cfg.mid) },
          uHighlightColor: { value: new THREE.Color(cfg.hi) },
          uRes: this.uResShared,
          uPx: this.uPxShared,
          uTime: this.uTimeShared,
          uMotion: this.uMotionShared,
          uPointerUv: this.uPointerUvShared,
          uColorOrigin: this.uColorOrigin,
          uColorRadius: this.uColorRadius,
          uColorFrom: this.uColorFrom,
          uColorTo: this.uColorTo,
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });

      const geo = new THREE.PlaneGeometry(1, 1, 1, 1);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = cfg.order;
      mesh.frustumCulled = false;
      this.worldScene.add(mesh);

      this.placedLayers.set(id, {
        id,
        mesh,
        mat,
        tex,
        imgAspect: img.naturalWidth / Math.max(1, img.naturalHeight),
        baseX: 0,
        baseY: 0,
        z: cfg.z,
        shiftX: cfg.shiftX,
        shiftY: cfg.shiftY,
      });
    }

    // Build 3D Perspective Depth-Corridor ("Alter" mode) reusing the exact loaded layer textures
    if (this.asciiTex) {
      const corridorSources: CorridorLayerSource[] = [];
      for (const [id, layer] of this.placedLayers.entries()) {
        const cfg = layerConfig[id];
        corridorSources.push({
          id,
          tex: layer.tex,
          imgAspect: layer.imgAspect,
          shadow: cfg.shadow,
          mid: cfg.mid,
          hi: cfg.hi,
        });
      }
      this.corridor.build(
        corridorSources,
        this.asciiTex,
        ASCII_GLYPHS.length,
        {
          uRes: this.uResShared,
          uPx: this.uPxShared,
          uTime: this.uTimeShared,
          uMotion: this.uMotionShared,
          uPointerUv: this.uPointerUvShared,
          uColorOrigin: this.uColorOrigin,
          uColorRadius: this.uColorRadius,
          uColorFrom: this.uColorFrom,
          uColorTo: this.uColorTo,
        },
        this.opts.author,
      );
      this.corridor.resize(this.viewW / Math.max(1, this.viewH));
    }

    this.titleMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: titlePlateFrag,
      uniforms: {
        tTitlePlate: { value: this.titleTex },
        uRes: this.uResShared,
        uColorOrigin: this.uColorOrigin,
        uColorRadius: this.uColorRadius,
        uColorFrom: this.uColorFrom,
        uColorTo: this.uColorTo,
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.titleMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 1), this.titleMat);
    this.titleMesh.renderOrder = 20;
    this.titleMesh.frustumCulled = false;
    this.worldScene.add(this.titleMesh);
  }

  setLayoutMetrics(metrics: WorldLayoutMetrics) {
    this.layoutMetrics = metrics;
    this.layoutWorldElements();
    if (this.phase !== 'live') {
      this.captureHeroFrame();
    }
  }

  setCameraPixels(xPx: number, yPx: number) {
    this.camPxX = xPx;
    this.camPxY = yPx;
  }

  private layoutWorldElements() {
    const visW = this.viewW / PX_PER_UNIT;
    const visH = this.viewH / PX_PER_UNIT;
    const narrow = this.viewW < 820;

    this.worldCam.left = -visW * 0.5;
    this.worldCam.right = visW * 0.5;
    this.worldCam.top = visH * 0.5;
    this.worldCam.bottom = -visH * 0.5;
    this.worldCam.position.set(this.camPxX / PX_PER_UNIT, -this.camPxY / PX_PER_UNIT, 20);
    this.worldCam.updateProjectionMatrix();

    const place = (id: WorldLayerId, x: number, y: number, h: number) => {
      const layer = this.placedLayers.get(id);
      if (!layer) return;
      layer.baseX = x;
      layer.baseY = y;
      layer.mesh.scale.set(h * layer.imgAspect, h, 1);
      layer.mesh.position.set(x, y, layer.z);
    };

    const u = Math.min(visW, visH);

    // 1) HERO (origin 0, 0)
    place('heroEclipse', -visW * (narrow ? 0.08 : 0.09), visH * (narrow ? 0.02 : 0.03), u * (narrow ? 0.88 : 0.82));
    place('heroMoon', -visW * (narrow ? 0.25 : 0.24), -visH * (narrow ? 0.18 : 0.19), u * (narrow ? 0.68 : 0.64));
    place('heroFern', -visW * (narrow ? 0.14 : 0.15), -visH * (narrow ? 0.08 : 0.07), u * (narrow ? 0.82 : 0.78));

    if (this.titleMesh) {
      const plateAspect = PLATE_W / PLATE_H;
      const tw = visW * (narrow ? 0.80 : 0.44);
      const th = tw / plateAspect;
      const tx = visW * (narrow ? 0.40 : 0.38) - tw * 0.5;
      const ty = visH * (narrow ? 0.30 : 0.34) - th * 0.5;
      this.titleMesh.scale.set(tw, th, 1);
      this.titleMesh.position.set(tx, ty, 1.0);
    }

    // 2) ABOUT (anchored cleanly along the diagonal scroll path — torn strip & botanical leaf plate, zero grass!)
    const aboutX = this.layoutMetrics.aboutCenterX / PX_PER_UNIT;
    const aboutY = -this.layoutMetrics.aboutCenterY / PX_PER_UNIT;
    place('aboutTornStrip', aboutX - visW * (narrow ? 0.36 : 0.43), aboutY + visH * 0.02, visH * 0.50);
    place('aboutLeafPlate', aboutX + visW * (narrow ? 0.36 : 0.42), aboutY + visH * 0.02, visH * 0.48);

    // 3) SELECTED WORK HORIZONTAL LIGHT TABLE (optical blossom dial + moth, zero shattered glass!)
    const workStartX = this.layoutMetrics.workStartX / PX_PER_UNIT;
    const workY = -this.layoutMetrics.workTopY / PX_PER_UNIT;
    const wSpan = Math.max(visW * 1.4, this.layoutMetrics.workShiftX / PX_PER_UNIT);
    place(
      'workBlossom',
      narrow ? workStartX - visW * 0.18 : workStartX + wSpan * 0.05,
      workY + visH * (narrow ? 0.28 : 0.24),
      visH * (narrow ? 0.54 : 0.66),
    );
    place('workMoth', workStartX + wSpan * 0.94, workY + visH * 0.30, visH * 0.38);

    // 4) CONTACT (anchored cleanly along the continuing diagonal exit!)
    const contactX = this.layoutMetrics.contactCenterX / PX_PER_UNIT;
    const contactY = -this.layoutMetrics.contactCenterY / PX_PER_UNIT;
    place('contactOpOrb', contactX - visW * (narrow ? 0.30 : 0.34), contactY - visH * 0.14, u * 0.62);
  }

  /** Capture Hero in its default active Color Mode so reel -> live has zero color flash! */
  private captureHeroFrame() {
    if (!this.worldPlane) return;
    const visW = this.viewW / PX_PER_UNIT;
    const visH = this.viewH / PX_PER_UNIT;
    const aspect = visW / Math.max(0.001, visH);
    const picAspect = PIC_W / PIC_H;

    const fracW = aspect >= picAspect ? 1 : aspect / picAspect;
    const fracH = aspect >= picAspect ? picAspect / aspect : 1;
    const apW = visW / fracW;
    const apH = visH / fracH;

    this.heroCaptureCam.left = -apW * 0.5;
    this.heroCaptureCam.right = apW * 0.5;
    this.heroCaptureCam.top = apH * 0.5;
    this.heroCaptureCam.bottom = -apH * 0.5;
    this.heroCaptureCam.position.set(0, 0, 20);
    this.heroCaptureCam.updateProjectionMatrix();

    // Match active Color Mode on Cell 0 with static rest pose
    const prevMotion = this.uMotionShared.value;
    this.uMotionShared.value = 0;

    for (const layer of this.placedLayers.values()) {
      layer.mesh.position.set(layer.baseX, layer.baseY, layer.z);
    }

    this.renderer.setRenderTarget(this.heroRT);
    this.renderer.setClearColor(0x0a0a0c, 1);
    this.renderer.clear();
    this.renderer.render(this.worldScene, this.heroCaptureCam);
    this.renderer.setRenderTarget(null);

    this.uMotionShared.value = prevMotion;
  }

  private computeReelDistances() {
    const aspect = Math.max(0.4, this.viewW / Math.max(1, this.viewH));
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.reelCam.fov / 2));
    const stripVisH = FILM_H / (aspect < 0.7 ? 0.34 : 0.48);
    this.rollDist = stripVisH / (2 * tanHalf);
    this.fullBleedDist = Math.min((PIC_H * 0.5) / tanHalf, (PIC_W * 0.5) / (tanHalf * aspect));
  }

  start() {
    this.last = performance.now() / 1000;
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.tick();
    };
    loop();
  }

  hold(on: boolean) {
    this.holding = on;
    if (on && this.phase === 'hold' && this.holdP < 0.03) {
      this.opts.sound.click(0.38, 0, 1);
    }
  }

  setPointer(ndc: { x: number; y: number } | null) {
    this.pointerIn = ndc !== null;
    if (ndc) this.pointer.set(ndc.x, ndc.y);
  }

  setAlterMode(on: boolean) {
    if (this.alterActive === on) return;
    this.alterActive = on;
    this.alterFrom = this.alterT;
    this.alterStart = performance.now() / 1000;
    if (this.opts.reducedMotion) {
      this.alterT = on ? 1 : 0;
    }
  }

  getAlterMode(): boolean {
    return this.alterActive;
  }

  tryClickCorridorWord(clientX: number, clientY: number): boolean {
    if (!this.alterActive && this.alterT < 0.5) return false;
    return this.corridor.tryClickWord(clientX, clientY, this.viewW, this.viewH);
  }

  skipIntro() {
    if (this.phase !== 'live') {
      this.enterLive(true);
    }
  }

  replay() {
    this.holdP = 0;
    this.holding = false;
    this.holdShown = performance.now() / 1000;
    this.camPxX = 0;
    this.camPxY = 0;
    this.alterActive = false;
    this.alterT = 0;
    this.colorActive = true;
    this.colorAnimating = false;
    this.uColorFrom.value = 1;
    this.uColorTo.value = 1;
    this.uColorRadius.value = 4.0;
    this.uWaveEdge.value = 0;
    this.uColorOnShared.value = 1.0;
    if (this.canister) {
      this.canister.leaderUniforms.uColorOn.value = 1.0;
    }
    this.captureHeroFrame();
    this.setPhase('hold');
    this.opts.onHold(0);
    this.opts.sound.click(0.5, 0, 0);
  }

  private enterReel() {
    this.captureHeroFrame();
    this.reelStart = performance.now() / 1000;
    this.reelLastClickedFrame = 99;
    this.setPhase('reel');
  }

  private enterLive(skipped = false) {
    this.camPxX = 0;
    this.camPxY = 0;
    this.alterActive = false;
    this.alterT = 0;
    this.setPhase('live');
    if (!skipped) {
      this.opts.sound.click(1.0, 0, 0);
      this.opts.sound.click(0.7, 0.14, 1);
    } else {
      this.opts.sound.click(0.55, 0, 0);
    }
  }

  private resize() {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.viewW = w;
    this.viewH = h;

    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);

    const rtW = Math.max(2, Math.floor(w * this.dpr));
    const rtH = Math.max(2, Math.floor(h * this.dpr));
    this.rt.setSize(rtW, rtH);

    this.uResShared.value.set(rtW, rtH);
    this.uPxShared.value = this.dpr;

    this.canCam.aspect = w / h;
    this.canCam.updateProjectionMatrix();

    this.reelCam.aspect = w / h;
    this.reelCam.updateProjectionMatrix();

    this.corridor.resize(w / h);

    this.computeReelDistances();
    this.layoutWorldElements();
    if (this.worldPlane) {
      this.captureHeroFrame();
    }
  }

  private tick() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, Math.max(0.001, now - this.last));
    this.last = now;

    this.uTimeShared.value = now;

    const k = 1 - Math.exp(-dt * 4.5);
    this.pointerSmooth.lerp(this.pointerIn ? this.pointer : ZERO_V2, k);
    this.uPointerUvShared.value.set(
      this.pointerSmooth.x * 0.5 + 0.5,
      this.pointerSmooth.y * 0.5 + 0.5,
    );

    if (this.phase === 'loading') {
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x0a0a0c, 1);
      this.renderer.clear();
      return;
    }

    if (this.phase === 'hold' || this.phase === 'thread') {
      this.renderCanister(now, dt);
      return;
    }

    if (this.phase === 'reel') {
      this.renderReel(now);
      return;
    }

    this.renderLiveWorld(now, dt);
  }

  private renderCanister(now: number, dt: number) {
    const c = this.canister;
    if (!c) return;
    const cu = this.compositeMat.uniforms;
    const reduced = this.opts.reducedMotion;
    const t = now - this.holdShown;

    const aspect = this.viewW / Math.max(1, this.viewH);
    const visH = Math.max(110, 98 / aspect);
    const halfW = (visH * aspect) / 2;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.canCam.fov / 2));
    const deskDist = visH / (2 * tanHalf);

    if (this.phase === 'hold') {
      const rate = reduced ? 0.45 : HOLD_TIME;
      this.holdP = clamp01(this.holdP + (this.holding ? dt / rate : -dt / 0.42));
      this.opts.onHold(this.holdP);

      const e = easeInOutCubic(this.holdP);
      const idle = reduced ? 0 : 1;
      const arrive = reduced ? 1 : easeOutQuart(smooth(0.02, 1.2, t));
      const slide = Math.min(22, halfW * 0.22);
      const gx = -halfW * 0.16 - e * slide;

      c.group.position.set(
        gx + (1 - arrive) * 20,
        Math.sin(t * 0.9) * 1.0 * idle + e * 2.5 + (1 - arrive) * 6,
        e * 10 - (1 - arrive) * 110,
      );
      c.group.rotation.set(
        (0.05 + 0.025 * Math.sin(t * 0.65) * idle) * (1 - e * 0.4),
        -0.30 + 0.07 * Math.sin(t * 0.45) * idle - e * 0.14 + (1 - arrive) * 1.35,
        0.025 * Math.sin(t * 0.7) * idle * (1 - e),
      );
      c.group.updateMatrixWorld();

      const stripLen = 42 + e * 74;
      c.setLeader(stripLen, e * 0.9);
      c.setTime(now);
      c.leaderUniforms.uLit.value = 1.0;

      this.canCam.position.set(
        this.pointerSmooth.x * 2.8,
        4.5 - this.pointerSmooth.y * 1.8,
        deskDist * (1 - 0.08 * e),
      );
      this.canCam.rotation.set(-Math.atan2(3, deskDist), -this.pointerSmooth.x * 0.012, 0);
      this.canCam.updateProjectionMatrix();

      if (this.holdP >= 1) {
        if (reduced) {
          this.enterLive(true);
          return;
        }
        this.holding = false;
        this.threadStart = now;
        this.threadStartCam.copy(this.canCam.position);
        this.threadStartRot.copy(this.canCam.rotation);
        this.threadStartLen = stripLen;
        this.opts.sound.click(0.95, 0, 0);
        this.setPhase('thread');
      }

      cu.uMode.value = 0;
      cu.uExposure.value = smooth(0.0, 0.25, t);
      cu.uVelVec.value.set(0, 0);
      cu.uLampC.value.set(0.5, 0.52);
    } else {
      const w = clamp01((now - this.threadStart) / THREAD_TIME);
      const a = easeInOutCubic(w);

      c.group.rotation.set(
        THREE.MathUtils.lerp(c.group.rotation.x, 0, 1 - Math.exp(-dt * 12)),
        THREE.MathUtils.lerp(c.group.rotation.y, 0, 1 - Math.exp(-dt * 12)),
        THREE.MathUtils.lerp(c.group.rotation.z, 0, 1 - Math.exp(-dt * 12)),
      );
      c.group.position.set(
        THREE.MathUtils.lerp(c.group.position.x, -halfW * 0.52, a),
        THREE.MathUtils.lerp(c.group.position.y, 0, 1 - Math.exp(-dt * 10)),
        THREE.MathUtils.lerp(c.group.position.z, 0, 1 - Math.exp(-dt * 10)),
      );
      c.group.updateMatrixWorld();

      const targetLen = 56 + PITCH * 1.45;
      const feedLen = THREE.MathUtils.lerp(this.threadStartLen, targetLen, a);
      c.setLeader(feedLen, 1.0);
      c.setTime(now);
      c.leaderUniforms.uLit.value = 1.0 - a;

      const lipWorld = c.slit.clone().applyMatrix4(c.group.matrixWorld);
      const frame1CenterX = lipWorld.x + feedLen - 56 - PITCH * 0.5;
      const camX = THREE.MathUtils.lerp(this.threadStartCam.x, frame1CenterX, a);
      const camY = THREE.MathUtils.lerp(this.threadStartCam.y, 0, a);
      const camZ = THREE.MathUtils.lerp(this.threadStartCam.z, this.rollDist, a);

      this.canCam.position.set(camX, camY, camZ);
      this.canCam.rotation.set(
        THREE.MathUtils.lerp(this.threadStartRot.x, 0, a),
        THREE.MathUtils.lerp(this.threadStartRot.y, 0, a),
        THREE.MathUtils.lerp(this.threadStartRot.z, 0, a),
      );
      this.canCam.updateProjectionMatrix();

      cu.uMode.value = 0;
      cu.uExposure.value = 1.0;
      cu.uVelVec.value.set(0, 0);
      cu.uLampC.value.set(0.5, 0.5);

      if (w >= 1) {
        this.enterReel();
        return;
      }
    }

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x0a0a0c, 0);
    this.renderer.clear();
    this.renderer.render(c.scene, this.canCam);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);
  }

  private renderReel(now: number) {
    if (!this.reelMat || !this.reelStrip) return;
    const reduced = this.opts.reducedMotion;
    const elapsed = now - this.reelStart;

    if (reduced || elapsed >= this.reelTotalDur) {
      this.enterLive(reduced);
      return;
    }

    let slot = this.reelSchedule[this.reelSchedule.length - 1];
    for (let i = 0; i < this.reelSchedule.length; i++) {
      if (elapsed < this.reelSchedule[i].end) {
        slot = this.reelSchedule[i];
        break;
      }
    }

    const frameInt = slot.frame;
    if (frameInt < this.reelLastClickedFrame) {
      this.reelLastClickedFrame = frameInt;
      if (frameInt > 0) {
        this.opts.sound.click(0.68 + (frameInt % 2) * 0.14, 0, frameInt % 2);
      } else {
        this.opts.sound.click(0.95, 0, 0);
        this.opts.sound.click(0.68, 0.13, 1);
      }
    }

    const zoomEndTime = this.reelSchedule[4]?.end ?? 1.6;
    const zoomT = clamp01(elapsed / Math.max(0.4, zoomEndTime));
    const camZ = THREE.MathUtils.lerp(this.rollDist, this.fullBleedDist, easeInOutCubic(zoomT));

    this.reelCam.position.set(0, 0, camZ);
    this.reelCam.rotation.set(0, 0, 0);
    this.reelCam.updateProjectionMatrix();

    this.reelMat.uniforms.uOffset.value = frameInt;
    this.reelMat.uniforms.uTime.value = now;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x0a0a0c, 0);
    this.renderer.clear();
    this.renderer.render(this.reelScene, this.reelCam);

    const cu = this.compositeMat.uniforms;
    cu.uMode.value = 1;
    cu.uExposure.value = 1.0;
    cu.uVelVec.value.set(0, 0);
    cu.uLampC.value.set(0.5, 0.5);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);
  }

  private renderLiveWorld(now: number, dt: number) {
    if (!this.worldPlane) return;
    const reduced = this.opts.reducedMotion;

    if (this.colorAnimating) {
      const t = clamp01((now - this.colorWaveStart) / COLOR_WAVE_DURATION);
      const eased = easeInOutCubic(t);
      this.uColorRadius.value = eased * this.colorWaveMaxR;
      this.uWaveEdge.value = Math.sin(t * Math.PI);
      if (t >= 1) {
        this.colorAnimating = false;
        this.uColorFrom.value = this.colorActive ? 1 : 0;
        this.uColorTo.value = this.colorActive ? 1 : 0;
        this.uWaveEdge.value = 0;
      }
    }

    // Smooth wall-clock morph (~0.72s) between flat 2D Hero print (0) and 3D depth corridor (1)
    const alterTarget = this.alterActive ? 1 : 0;
    if (reduced) {
      this.alterT = alterTarget;
    } else if (this.alterT !== alterTarget) {
      const p = clamp01((now - this.alterStart) / 0.72);
      this.alterT = THREE.MathUtils.lerp(this.alterFrom, alterTarget, easeInOutCubic(p));
      if (p >= 1) this.alterT = alterTarget;
    }
    const alterE = this.alterT;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x0a0a0c, 1);
    this.renderer.clear();

    if (alterE < 0.998) {
      this.worldCam.zoom = 1 + alterE * 0.24;
      this.worldCam.position.set(this.camPxX / PX_PER_UNIT, -this.camPxY / PX_PER_UNIT, 20);
      this.worldCam.updateProjectionMatrix();

      const px = reduced ? 0 : this.pointerSmooth.x;
      const py = reduced ? 0 : this.pointerSmooth.y;
      for (const layer of this.placedLayers.values()) {
        layer.mesh.position.set(
          layer.baseX + px * layer.shiftX,
          layer.baseY + py * layer.shiftY,
          layer.z,
        );
      }

      this.renderer.render(this.worldScene, this.worldCam);
    }

    if (alterE > 0.002) {
      this.corridor.update(dt, now, alterE, this.pointerSmooth, reduced);
      this.renderer.render(this.corridor.scene, this.corridor.cam);
    }

    const cu = this.compositeMat.uniforms;
    cu.uMode.value = 2;
    cu.uExposure.value = 1.0;
    cu.uVelVec.value.set(0, 0);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.canister?.dispose();
    this.atlas?.dispose();
    this.asciiTex?.dispose();
    this.reelStrip?.geometry.dispose();
    this.reelMat?.dispose();
    this.worldTex?.dispose();
    this.titleTex?.dispose();
    this.titleMesh?.geometry.dispose();
    this.titleMat?.dispose();
    this.corridor.dispose();
    for (const layer of this.placedLayers.values()) {
      layer.mesh.geometry.dispose();
      layer.mat.dispose();
      layer.tex.dispose();
    }
    this.placedLayers.clear();
    this.worldPlane?.geometry.dispose();
    this.worldMat?.dispose();
    this.compositeMat.dispose();
    this.quadGeo.dispose();
    this.rt.dispose();
    this.heroRT.dispose();
    this.renderer.dispose();
  }
}
