import * as THREE from 'three';
import { createCanister, type Canister } from './canister';
import { compositeFrag, fullscreenVert, stripFrag, stripVert, worldFrag, worldVert } from './shaders';
import {
  buildStripAtlas,
  FILM_H,
  FRAME_COUNT,
  PIC_H,
  PIC_W,
  PITCH,
  type StripAtlasResources,
  type UvRect,
} from './stripAtlas';
import type { Sound } from './sound';
import type { FlashFrame } from '../content';

THREE.ColorManagement.enabled = false;

export type EnginePhase = 'loading' | 'hold' | 'thread' | 'reel' | 'live';

export interface V2EngineOptions {
  reducedMotion: boolean;
  frames: FlashFrame[];
  worldUrl: string;
  author: string;
  sound: Sound;
  onProgress: (fraction: number) => void;
  onPhaseChange: (phase: EnginePhase) => void;
  onHold: (progress: number) => void;
  onScrollProgress: (progress: number) => void;
}

const HOLD_TIME = 1.05;
const THREAD_TIME = 0.56;
const REEL_STEP_DURS = [0.34, 0.30, 0.30, 0.32, 0.34, 0.36, 0.38, 0.42, 0.48, 0.54]; // crisp snap cuts
const REEL_FINAL_HOLD = 0.18;
const WORLD_WIDTH = 160;
const PLATE_W = 1400;
const PLATE_H = 660;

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
  private compositeScene = new THREE.Scene();
  private compositeMat: THREE.ShaderMaterial;
  private quadGeo = new THREE.PlaneGeometry(2, 2);
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  private canCam = new THREE.PerspectiveCamera(26, 1, 0.5, 4000);
  private canister: Canister | null = null;
  private atlas: StripAtlasResources | null = null;

  // Continuous 35mm film strip scene (Phase 'reel')
  private reelScene = new THREE.Scene();
  private reelCam = new THREE.PerspectiveCamera(26, 1, 0.5, 4000);
  private reelMat: THREE.ShaderMaterial | null = null;
  private reelStrip: THREE.Mesh | null = null;

  // Tall continuous monochrome darkroom mural scene (Phase 'live')
  private worldScene = new THREE.Scene();
  private worldCam = new THREE.PerspectiveCamera(36, 1, 0.1, 1200);
  private worldMat: THREE.ShaderMaterial | null = null;
  private worldPlane: THREE.Mesh | null = null;
  private worldTex: THREE.Texture | null = null;
  private worldImg: HTMLImageElement | null = null;
  private worldAspect = 4 / 9;
  private worldH = WORLD_WIDTH / (4 / 9);
  private titleCanvas: HTMLCanvasElement | null = null;
  private titleTex: THREE.CanvasTexture | null = null;
  private titleRectUv: UvRect = { minU: 0.2, maxU: 0.4, minV: 0.8, maxV: 0.95 };

  // Strictly downward subtle-diagonal camera trajectory
  private camCurve: THREE.CatmullRomCurve3 | null = null;

  private phase: EnginePhase = 'loading';
  private viewW = 1;
  private viewH = 1;
  private dpr = 1;
  private raf = 0;
  private last = 0;
  private resizeObserver: ResizeObserver;

  // Hold + thread handoff state
  private holdShown = 0;
  private holding = false;
  private holdP = 0;
  private threadStart = 0;
  private threadStartCam = new THREE.Vector3();
  private threadStartRot = new THREE.Euler();
  private threadStartLen = 42;

  // Reel instant snap-cut state
  private reelStart = 0;
  private reelSchedule: { start: number; end: number; frame: number }[] = [];
  private reelTotalDur = 3.96;
  private reelLastClickedFrame = 99;
  private rollDist = 140;
  private fullBleedDist = 60;

  // Live downward scroll state
  private targetProgress = 0;
  private camProgress = 0;
  private camVel = 0;
  private pointer = new THREE.Vector2(0, 0);
  private pointerSmooth = new THREE.Vector2(0, 0);
  private pointerIn = false;

  constructor(canvas: HTMLCanvasElement, opts: V2EngineOptions) {
    this.canvas = canvas;
    this.opts = opts;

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

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: fullscreenVert,
      fragmentShader: compositeFrag,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: this.rt.texture },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPx: { value: 1 },
        uTime: { value: 0 },
        uExposure: { value: 0 },
        uMotion: { value: opts.reducedMotion ? 0 : 1 },
        uMode: { value: 0 },
        uVelVec: { value: new THREE.Vector2(0, 0) },
        uLampC: { value: new THREE.Vector2(0.5, 0.52) },
      },
    });
    this.compositeScene.add(new THREE.Mesh(this.quadGeo, this.compositeMat));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);

    // Precompute discrete snap-cut schedule: 10 -> 9 -> ... -> 1 -> 0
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

  async load() {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    const total = this.opts.frames.length + 1;
    let done = 0;
    const bump = () => {
      done += 1;
      this.opts.onProgress(done / total);
    };

    const [frameImgs, worldImg] = await Promise.all([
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
    ]);

    const maxTex = this.renderer.capabilities.maxTextureSize;
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.atlas = buildStripAtlas(this.opts.frames, frameImgs, maxTex, maxAniso);

    this.worldImg = worldImg;
    this.worldAspect = worldImg.naturalWidth / Math.max(1, worldImg.naturalHeight);
    this.worldH = WORLD_WIDTH / this.worldAspect;
    this.worldTex = new THREE.Texture(worldImg);
    this.worldTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.worldTex.magFilter = THREE.LinearFilter;
    this.worldTex.anisotropy = Math.min(8, maxAniso);
    this.worldTex.generateMipmaps = true;
    this.worldTex.needsUpdate = true;

    this.titleCanvas = renderTitlePlateCanvas(this.opts.author);
    this.buildWorldScene();
    this.buildReelScene();

    this.canister = createCanister(this.atlas);
    this.resize();

    this.renderer.compile(this.canister.scene, this.canCam);
    this.renderer.compile(this.reelScene, this.reelCam);
    this.renderer.compile(this.worldScene, this.worldCam);
    this.renderer.compile(this.compositeScene, this.quadCam);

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

  private buildWorldScene() {
    this.worldScene.clear();
    const geo = new THREE.PlaneGeometry(WORLD_WIDTH, this.worldH, 1, 1);

    this.titleTex = new THREE.CanvasTexture(this.titleCanvas!);
    this.titleTex.minFilter = THREE.LinearFilter;
    this.titleTex.magFilter = THREE.LinearFilter;
    this.titleTex.generateMipmaps = false;
    this.titleTex.needsUpdate = true;

    this.worldMat = new THREE.ShaderMaterial({
      vertexShader: worldVert,
      fragmentShader: worldFrag,
      uniforms: {
        tWorld: { value: this.worldTex },
        tTitlePlate: { value: this.titleTex },
        uTitleRect: { value: new THREE.Vector4(0.2, 0.8, 0.4, 0.95) },
        uTitleReveal: { value: 1 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uWorldAspect: { value: this.worldAspect },
        uTime: { value: 0 },
        uHeroCenter: { value: new THREE.Vector2(0.5, 0.88) },
        uHeroSpan: { value: new THREE.Vector2(0.7, 0.2) },
      },
      depthWrite: true,
    });

    this.worldPlane = new THREE.Mesh(geo, this.worldMat);
    this.worldScene.add(this.worldPlane);
  }

  /**
   * Compute strictly downward subtle-diagonal camera trajectory AND an exact 16:9
   * Hero aperture rectangle so Cell 0 swaps into Phase 'live' with ZERO stretch!
   */
  private computeWorldRig() {
    if (!this.worldMat) return;
    const aspect = Math.max(0.4, this.viewW / Math.max(1, this.viewH));
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.worldCam.fov / 2));
    const picAspect = PIC_W / PIC_H;

    // Exact cover fractions of the 16:9 film aperture visible inside this viewport
    const fracW = aspect >= picAspect ? 1 : aspect / picAspect;
    const fracH = aspect >= picAspect ? picAspect / aspect : 1;

    // Pick visW so BOTH the viewport AND its full 16:9 Hero aperture stay inside the tall mural
    const maxVisWByAp = WORLD_WIDTH * 0.92 * fracW;
    const maxVisHByAp = this.worldH * 0.28 * fracH;
    const narrow = aspect < 0.95;
    const desiredVisW = WORLD_WIDTH * (narrow ? 0.28 : 0.74);
    const visW = Math.min(maxVisWByAp, maxVisHByAp * aspect, desiredVisW);
    const visH = visW / aspect;
    const z = visH / (2 * tanHalf);

    const apWorldW = visW / fracW;
    const apWorldH = visH / fracH;
    const apHalfU = (apWorldW * 0.5) / WORLD_WIDTH;
    const apHalfV = (apWorldH * 0.5) / this.worldH;
    const halfU = (visW * 0.5) / WORLD_WIDTH;
    const halfV = (visH * 0.5) / this.worldH;

    const clampU = (u: number, padU: number) => Math.max(padU + 0.004, Math.min(1 - padU - 0.004, u));
    const clampV = (v: number, padV: number) => Math.max(padV + 0.004, Math.min(1 - padV - 0.004, v));

    const uvToWorld = (u: number, v: number, padU: number, padV: number) =>
      new THREE.Vector3(
        (clampU(u, padU) - 0.5) * WORLD_WIDTH,
        (clampV(v, padV) - 0.5) * this.worldH,
        z,
      );

    // Strictly downward journey with a gentle subtle diagonal S-sway (zero U-turns!)
    const heroU = clampU(0.50, apHalfU);
    const heroV = clampV(0.895, apHalfV);
    const wpHero = new THREE.Vector3((heroU - 0.5) * WORLD_WIDTH, (heroV - 0.5) * this.worldH, z);
    const wpMid1 = uvToWorld(0.43, 0.64, halfU, halfV);
    const wpMid2 = uvToWorld(0.57, 0.38, halfU, halfV);
    const wpEnd = uvToWorld(0.48, 0.11, halfU, halfV);

    this.camCurve = new THREE.CatmullRomCurve3([wpHero, wpMid1, wpMid2, wpEnd], false, 'centripetal', 0.45);

    // Exact 16:9 world UV aperture matching Cell 0 of the film strip pixel-for-pixel
    const apertureRectUv: UvRect = {
      minU: heroU - apHalfU,
      maxU: heroU + apHalfU,
      minV: heroV - apHalfV,
      maxV: heroV + apHalfV,
    };

    const spanU = halfU * 2;
    const spanV = halfV * 2;
    const hMinU = heroU - halfU;
    const hMinV = heroV - halfV;

    // Aspect-locked "Andy Sarne" in the upper-right-center of the visible Hero viewport
    const plateAspect = PLATE_W / PLATE_H;
    const rectW = (narrow ? spanU * 0.80 : spanU * 0.44) * WORLD_WIDTH;
    const rectH = rectW / plateAspect;
    const du = rectW / WORLD_WIDTH;
    const dv = rectH / this.worldH;

    const maxU = narrow ? hMinU + spanU * 0.90 : hMinU + spanU * 0.88;
    const minU = maxU - du;
    const maxV = narrow ? hMinV + spanV * 0.80 : hMinV + spanV * 0.84;
    const minV = maxV - dv;
    this.titleRectUv = { minU, maxU, minV, maxV };

    this.worldMat.uniforms.uTitleRect.value.set(minU, minV, maxU, maxV);
    this.worldMat.uniforms.uWorldAspect.value = this.worldAspect;
    this.worldMat.uniforms.uHeroCenter.value.set(heroU, heroV);
    this.worldMat.uniforms.uHeroSpan.value.set(spanU, spanV);

    if (this.atlas && this.worldImg && this.titleCanvas) {
      this.atlas.updateHeroCell(
        this.worldImg,
        apertureRectUv,
        { u: heroU, v: heroV },
        { du: spanU, dv: spanV },
        this.worldAspect,
        this.titleCanvas,
        this.titleRectUv,
      );
    }
  }

  private computeReelDistances() {
    const aspect = Math.max(0.4, this.viewW / Math.max(1, this.viewH));
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.reelCam.fov / 2));
    const stripVisH = FILM_H / (aspect < 0.7 ? 0.34 : 0.48);
    this.rollDist = stripVisH / (2 * tanHalf);
    // Exact full-bleed cover distance (no fudge factor -> pixel-identical handoff into live Hero!)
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

  setTargetProgress(p: number) {
    this.targetProgress = clamp01(p);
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
    this.targetProgress = 0;
    this.camProgress = 0;
    this.camVel = 0;
    this.setPhase('hold');
    this.opts.onHold(0);
    this.opts.sound.click(0.5, 0, 0);
  }

  private enterReel() {
    this.reelStart = performance.now() / 1000;
    this.reelLastClickedFrame = 99;
    this.setPhase('reel');
  }

  private enterLive(skipped = false) {
    this.targetProgress = 0;
    this.camProgress = 0;
    this.camVel = 0;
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

    this.compositeMat.uniforms.uRes.value.set(rtW, rtH);
    this.compositeMat.uniforms.uPx.value = this.dpr;

    this.canCam.aspect = w / h;
    this.canCam.updateProjectionMatrix();

    this.reelCam.aspect = w / h;
    this.reelCam.updateProjectionMatrix();

    this.worldCam.aspect = w / h;
    this.worldCam.updateProjectionMatrix();

    this.computeReelDistances();
    this.computeWorldRig();
  }

  private tick() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, Math.max(0.001, now - this.last));
    this.last = now;

    this.compositeMat.uniforms.uTime.value = now;

    const k = 1 - Math.exp(-dt * 4.2);
    this.pointerSmooth.lerp(this.pointerIn ? this.pointer : ZERO_V2, k);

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

    // Calm zoom from bordered 35mm strip to exact full-bleed across the first 5 frames
    const zoomEndTime = this.reelSchedule[4]?.end ?? 1.6;
    const zoomT = clamp01(elapsed / Math.max(0.4, zoomEndTime));
    const camZ = THREE.MathUtils.lerp(this.rollDist, this.fullBleedDist, easeInOutCubic(zoomT));

    this.reelCam.position.set(0, 0, camZ);
    this.reelCam.rotation.set(0, 0, 0);
    this.reelCam.updateProjectionMatrix();

    // Exact integer snap-cut frame (zero horizontal slide / zero dizziness)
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
    if (!this.worldMat || !this.camCurve) return;
    const reduced = this.opts.reducedMotion;

    const prevP = this.camProgress;
    const chaseRate = reduced ? 20 : 8.5;
    this.camProgress += (this.targetProgress - this.camProgress) * (1 - Math.exp(-dt * chaseRate));
    if (Math.abs(this.targetProgress - this.camProgress) < 0.0002) {
      this.camProgress = this.targetProgress;
    }

    const instVel = (this.camProgress - prevP) / Math.max(dt, 0.001);
    this.camVel += (instVel - this.camVel) * (1 - Math.exp(-dt * 10));

    const camPt = this.camCurve.getPoint(this.camProgress);
    const tangent = this.camCurve.getTangent(this.camProgress);

    this.worldCam.position.copy(camPt);
    this.worldCam.rotation.set(0, 0, 0);
    this.worldCam.updateProjectionMatrix();

    if (reduced) {
      this.worldMat.uniforms.uPointer.value.set(0, 0);
      this.worldMat.uniforms.uTime.value = 0;
    } else {
      this.worldMat.uniforms.uPointer.value.copy(this.pointerSmooth);
      this.worldMat.uniforms.uTime.value = now;
    }

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x0a0a0c, 1);
    this.renderer.clear();
    this.renderer.render(this.worldScene, this.worldCam);

    const cu = this.compositeMat.uniforms;
    cu.uMode.value = 2;
    cu.uExposure.value = 1.0;
    const vMag = THREE.MathUtils.clamp(this.camVel * 0.008, -0.009, 0.009);
    cu.uVelVec.value.set(tangent.x * vMag, tangent.y * vMag);

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);

    this.opts.onScrollProgress(this.camProgress);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.canister?.dispose();
    this.atlas?.dispose();
    this.reelStrip?.geometry.dispose();
    this.reelMat?.dispose();
    this.worldTex?.dispose();
    this.titleTex?.dispose();
    this.worldPlane?.geometry.dispose();
    this.worldMat?.dispose();
    this.compositeMat.dispose();
    this.quadGeo.dispose();
    this.rt.dispose();
    this.renderer.dispose();
  }
}
