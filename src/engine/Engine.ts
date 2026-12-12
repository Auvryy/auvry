import * as THREE from 'three';

import { createCanister, LEADER_MAX, type Canister } from './canister';
import { createDesk, type Desk, type DeskHit, type DeskItem, type DeskNotes, type DeskView, type InspectItem } from './desk';
export type { DeskHit, DeskView, InspectItem };
import { compositeFrag, fullscreenVert } from './shaders';
import type { Sound } from './sound';
import { createWorld, FILM, PICTURE, PITCH, type FrameArt, type World } from './world';

// Colours are authored as display values; the composite writes them straight out.
THREE.ColorManagement.enabled = false;

type Phase = 'loading' | 'waiting' | 'hold' | 'thread' | 'intro' | 'push' | 'desk' | 'live';

/** Where the strip sits on screen at rest, in css pixels, so the page can lay its captions out around it. */
export interface Layout {
  stripTop: number;
  stripBottom: number;
  frameLeft: number;
  frameWidth: number;
  /** Narrow screens: the lifted frame sits at the top and its words go below this line. */
  pieceBottom: number;
  narrow: boolean;
}

/** What plays when a frame is taken out: a recording, or the screenshot itself, panned slowly. */
export type PlaySource = { kind: 'video'; src: string } | { kind: 'image'; src: string } | null;

interface EngineOptions {
  reducedMotion: boolean;
  arts: FrameArt[];
  /** After the last frame the roll repeats frames 1..cycle (the projects), so the intro has more to run through. */
  cycle: number;
  /** Per frame: what plays when it is opened; null frames don't open. */
  plays: PlaySource[];
  /** Plays inside the title frame as soon as the intro lands. */
  introVideo?: string;
  sound: Sound;
  onProgress: (fraction: number) => void;
  onLayout: (layout: Layout) => void;
  onFrame: (frame: number) => void;
  onIntroDone: () => void;
  /** What lies on the desk the roll lands on. */
  desk: { items: DeskItem[]; notes: DeskNotes };
  /** A cassette (or print) has been taken up: its page can play now. */
  onOpened?: (frame: number) => void;
  /** What is under the pointer on the desk changed without the pointer moving. */
  onDeskHit?: () => void;
  /** 0..1 while the visitor holds to load the film. */
  onHold?: (progress: number) => void;
  /** The film is loaded: the roll starts now. */
  onThreaded?: () => void;
}

// ---------- the intro ----------
// Black, then the strip fades in already running fast and out of focus. It advances
// one frame at a time, each advance a click, slowing like a camera being wound by hand,
// until the title frame lands.
const LEAD = 0.9; // seconds of black before the first advance
const FADE = [0.15, 3.4];
const EXTRA = 6; // frames beyond the last one that the intro starts from
const HOLD = 0.85; // after the title lands, before the page appears

// ---------- taking a frame out ----------
const LIFT = 1.15; // seconds to lift the frame out of the roll and bring it forward
const RETURN = 0.85;
const CLEAR = 1.1; // the print clears into the projected picture
// the end of the intro: the camera pushes into the title frame until its picture fills the screen,
// then the same picture is a print on the board, and the camera pulls back off it onto the desk
const PUSH_WAIT = 0.3; // after the title lands
const PUSH = 0.8;
const REVEAL = 2.6;

const HOLD_TIME = 1.25; // seconds of holding to load the film
const THREAD_TIME = 1.15; // the latch, then the camera follows the film into the gate, where the roll takes over
const PAN_PERIOD = 22; // a screenshot pans across and back in this many seconds

interface Step {
  start: number;
  move: number;
}

function introSteps(count: number): Step[] {
  const steps: Step[] = [];
  let t = LEAD;
  for (let k = 0; k < count; k++) {
    const f = count > 1 ? k / (count - 1) : 1;
    const interval = 0.1 + 0.8 * Math.pow(f, 2.4);
    const last = k === count - 1;
    const move = last ? 0.72 : Math.min(0.34, interval * 0.72);
    steps.push({ start: t, move });
    t += Math.max(interval, move + 0.035);
  }
  return steps;
}

const ZERO = new THREE.Vector2(0, 0);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);
const approach = (v: number, to: number, rate: number, dt: number) => v + (to - v) * (1 - Math.exp(-dt * rate));

/** uv scale and offset that cover the 3:2 picture with media of this aspect, panned (0..1) and zoomed (<= 1). */
function crop(out: THREE.Vector4, aspect: number, panX = 0.5, panY = 0.5, zoom = 1) {
  const frame = PICTURE.w / PICTURE.h;
  let sx = 1;
  let sy = 1;
  if (aspect > frame) sx = frame / aspect;
  else sy = aspect / frame;
  sx *= zoom;
  sy *= zoom;
  return out.set(sx, sy, (1 - sx) * panX, (1 - sy) * (1 - panY));
}

interface Media {
  tex: THREE.Texture;
  aspect: number;
  video?: HTMLVideoElement;
}

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private rt: THREE.WebGLRenderTarget;
  private inspectRt: THREE.WebGLRenderTarget;
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad = new THREE.PlaneGeometry(2, 2);
  private compositeScene = new THREE.Scene();
  private compositeMat: THREE.ShaderMaterial;
  private camera = new THREE.PerspectiveCamera(26, 1, 1, 4000);
  private world: World | null = null;
  private canister: Canister | null = null;
  private desk: Desk | null = null;
  private pushStart = 0;
  private deskReady = false;
  private deskHitNow: DeskHit = null;
  private opening: { frame: number; t: number; told: boolean } | null = null;
  private covered = false;
  private canCam = new THREE.PerspectiveCamera(26, 1, 1, 4000);
  private holding = false;
  private holdP = 0;
  private holdShown = 0;
  private threadStart = 0;
  /** Debug only: holds the cassette at this much loaded. */
  private frozenHold: number | null = null;
  private raycaster = new THREE.Raycaster();
  private media = new Map<string, Media>();

  private phase: Phase = 'loading';
  private introStart = 0;
  private steps: Step[] = [];
  private stepsClicked = -1;
  private stepsStarted = -1;
  /** Debug only: holds the intro at this many seconds. */
  private frozenAt: number | null = null;
  private last = 0;
  private raf = 0;

  // strip position in frames: frame n is centred when pos == n
  private pos = 0;
  private prevPos = 0;
  private target = 0;
  private tweenFrom = 0;
  private tweenStart = 0;
  private tweenDur = 0;
  private tweenLanded = true;
  private tweenClicked = true;

  private pointer = new THREE.Vector2(0, 0);
  private pointerSmooth = new THREE.Vector2(0, 0);
  private pointerIn = false;
  private hover = { frame: -1, picture: false, piece: false };
  private develop = 0;
  private glitch = 0;

  // the intro film in the title frame
  private titleMix = 0;
  private titleSince = -1;
  private videoSound = false;

  // the frame taken out of the roll
  private player = { frame: -1, p: 0, dir: 0, clear: 0, playAt: -1, media: null as Media | null };
  private pieceTarget = { pos: new THREE.Vector3(), rotY: 0, scale: 1 };

  // quality: the render scale drops if frames take too long
  private dprMax = 1.5;
  private dpr = 1;
  private slowFor = 0;
  private frameEma = 1 / 60;

  private stripPx = 1; // css px across the strip
  private viewW = 1;
  private canvas: HTMLCanvasElement;
  private opts: EngineOptions;
  private resizeObserver: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions) {
    this.canvas = canvas;
    this.opts = opts;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.camera.rotation.order = 'YXZ';
    this.dprMax = Math.min(window.devicePixelRatio || 1, 1.5);
    this.dpr = this.dprMax;

    this.rt = new THREE.WebGLRenderTarget(2, 2, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true, // the cassette is solid; the film itself ignores depth
      type: THREE.HalfFloatType,
    });
    this.inspectRt = new THREE.WebGLRenderTarget(2, 2, {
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
        tInspect: { value: this.inspectRt.texture },
        uInspect: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPx: { value: 1 },
        uTime: { value: 0 },
        uExposure: { value: 0 },
        uBlur: { value: 1 },
        uVel: { value: 0 },
        uMotion: { value: opts.reducedMotion ? 0 : 1 },
        uWear: { value: opts.reducedMotion ? 0.4 : 1 },
        uLeak: { value: 0 },
        uLampC: { value: new THREE.Vector2(0.5, 0.55) },
        tAtlas: { value: null },
        uGrid: { value: new THREE.Vector2(1, 1) },
        uCells: { value: new THREE.Vector3(1, 1, 1) },
        uSeed: { value: -1 },
        uCollage: { value: 0 },
        uGlitch: { value: 0 },
        uParallax: { value: new THREE.Vector2() },
        uQuiet: { value: new THREE.Vector4(0, 0, 0, 0) },
        uSharp: { value: 0.2 },
      },
    });
    this.compositeScene.add(new THREE.Mesh(this.quad, this.compositeMat));

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) (window as unknown as { __engine: Engine }).__engine = this;
  }

  /** Loads every frame of the roll. The screen stays black meanwhile. */
  async load() {
    const max = this.renderer.capabilities.maxTextureSize;
    this.world = await createWorld(this.opts.arts, this.opts.cycle, max, (done, total) => this.opts.onProgress(done / total));
    const wu = this.world.uniforms;
    wu.uMotion.value = this.opts.reducedMotion ? 0 : 1;
    this.compositeMat.uniforms.tAtlas.value = wu.tAtlas.value;
    this.compositeMat.uniforms.uGrid.value.copy(wu.uGrid.value as THREE.Vector2);

    if (this.opts.introVideo) {
      const m = this.mediaFor({ kind: 'video', src: this.opts.introVideo });
      if (m) {
        wu.tPlay.value = m.tex;
        wu.uPlayFrame.value = 0;
        crop(wu.uPlayCrop.value, m.aspect);
      }
    }
    this.resize();
    // compile and upload everything now so the first visible frames don't stall
    this.renderer.compile(this.world.scene, this.camera);
    this.renderer.compile(this.compositeScene, this.quadCam);
    this.renderer.initTexture(wu.tAtlas.value as THREE.Texture);
    this.renderer.initTexture(wu.tEdge.value as THREE.Texture);
    this.canister = createCanister(wu);
    this.renderer.compile(this.canister.scene, this.canCam);
    this.desk = await createDesk(this.opts.desk.items, this.opts.desk.notes, this.opts.reducedMotion);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
    this.renderer.compile(this.desk.scene, this.desk.camera);
    this.desk.textures.forEach((t) => this.renderer.initTexture(t));
    this.phase = 'waiting';
  }

  start() {
    this.last = performance.now() / 1000;
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  /** Brings the cassette out of the dark; holding loads it. */
  showCanister() {
    if (this.phase !== 'waiting') return;
    this.holdShown = performance.now() / 1000;
    this.holdP = 0;
    this.phase = 'hold';
  }

  /** The visitor presses (true) or lets go (false). */
  hold(on: boolean) {
    this.holding = on;
    if (on && this.phase === 'hold' && this.holdP < 0.02) this.opts.sound.click(0.32, 0, 1); // picked up
  }

  /** Debug only: hold the cassette this far loaded (0..1), or null to let it run. */
  freezeHold(p: number | null) {
    this.frozenHold = p;
  }

  /** Starts the roll. */
  begin() {
    if (this.phase !== 'waiting' && this.phase !== 'thread') return;
    const now = performance.now() / 1000;
    const count = this.opts.reducedMotion ? 0 : this.opts.arts.length - 1 + EXTRA;
    this.steps = introSteps(count);
    // from the cassette the film is already running: skip the wait in the dark
    // (midway through the first pull, where it is moving fastest, at the speed the film was fed)
    this.introStart = this.fromThread && this.steps.length ? now - this.steps[0].start - this.steps[0].move * 0.5 : now;
    this.stepsClicked = -1;
    this.stepsStarted = -1;
    this.pos = this.prevPos = count;
    this.target = 0;
    this.phase = 'intro';
  }

  /** Jumps to the end of the intro: the title frame, in focus. */
  skip() {
    if (this.phase !== 'intro') return;
    const now = performance.now() / 1000;
    const lastLand = this.introEnd() - HOLD;
    if (now - this.introStart < lastLand - 0.05) {
      this.introStart = now - lastLand + 0.05;
      this.stepsClicked = this.steps.length - 2;
    }
  }

  /** Debug only (dev builds or ?debug): hold the intro at a time in seconds, or null to let it run. */
  freezeIntro(t: number | null) {
    this.frozenAt = t;
  }

  /** Advances the roll to a frame, with one click per frame it passes. */
  goTo(frame: number) {
    if (this.phase !== 'live' || this.player.frame >= 0) return;
    const n = this.opts.arts.length;
    const target = Math.max(0, Math.min(n - 1, Math.round(frame)));
    if (target === this.target && this.tweenLanded) return;
    const dist = Math.abs(target - this.pos);
    this.tweenFrom = this.pos;
    this.target = target;
    this.tweenStart = performance.now() / 1000;
    this.tweenDur = this.opts.reducedMotion ? 0 : dist <= 1 ? 0.62 : Math.min(2.2, 0.6 + 0.2 * dist);
    this.tweenLanded = false;
    this.tweenClicked = false;
    this.glitch = Math.max(this.glitch, dist > 1 ? 0.9 : 0.6);
    this.opts.onFrame(target);
  }

  get frameIndex() {
    return this.target;
  }

  /** Lifts the frame in front out of the roll, brings it forward and plays it. */
  openPlayer(frame: number) {
    const w = this.world;
    const source = this.opts.plays[frame];
    if (!w || this.phase !== 'live' || frame !== this.target || !source) return false;
    if (this.player.frame >= 0 && this.player.frame !== frame) return false;
    const m = this.mediaFor(source);
    const pu = w.pieceUniforms;
    pu.uOnly.value = frame;
    pu.uOffset.value = frame;
    pu.uPlayFrame.value = frame;
    pu.uActive.value = frame;
    pu.uDevelop.value = 0;
    pu.uPlayClear.value = 0;
    pu.uPlayMix.value = 0;
    if (m) {
      pu.tPlay.value = m.tex;
      crop(pu.uPlayCrop.value, m.aspect);
    }
    w.uniforms.uCut.value = frame;
    w.piece.visible = true;
    this.player = { frame, p: this.player.frame === frame ? this.player.p : 0, dir: 1, clear: this.player.clear, playAt: -1, media: m };
    this.opts.sound.click(0.85);
    this.glitch = Math.max(this.glitch, 0.35);
    return true;
  }

  /** Puts the frame back in the roll. */
  closePlayer() {
    if (this.player.frame < 0) return;
    this.player.dir = -1;
    this.opts.sound.click(0.6);
  }

  get playing() {
    return this.player.frame;
  }

  /** Pointer in -1..1 (y up); null when it leaves the strip's canvas. */
  setPointer(ndc: { x: number; y: number } | null) {
    this.pointerIn = ndc !== null;
    if (ndc) this.pointer.set(ndc.x, ndc.y);
    if (this.phase === 'desk') {
      if (!this.deskReady || this.opening) return;
      this.deskHitNow = this.desk!.pick(ndc ? this.pointer : null);
      this.desk!.hover(this.deskHitNow);
      return;
    }
    this.pick();
  }

  /** The frame under the pointer, whether the pointer is on its picture, and whether it is on the frame taken out. */
  hovered() {
    return this.hover;
  }

  /** The browser lets sound play once the visitor has clicked or pressed a key; the intro film may then speak. */
  setVideoSound(on: boolean) {
    this.videoSound = on;
    this.applyVideoSound();
  }

  private applyVideoSound() {
    for (const [src, m] of this.media) {
      if (!m.video) continue;
      // only the introduction has a voice; project recordings are silent
      const audible = this.videoSound && src === this.opts.introVideo && (this.target === 0 || this.player.frame === 0);
      m.video.muted = !audible;
    }
  }

  private mediaFor(source: NonNullable<PlaySource>): Media | null {
    const have = this.media.get(source.src);
    if (have) return have;
    if (source.kind === 'image') {
      const img = this.world?.images.get(source.src);
      if (!img) return null;
      const tex = new THREE.Texture(img);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      const m = { tex, aspect: img.naturalWidth / img.naturalHeight };
      this.media.set(source.src, m);
      return m;
    }
    const video = document.createElement('video');
    video.src = source.src;
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('playsinline', '');
    const tex = new THREE.VideoTexture(video);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const m: Media = { tex, aspect: 16 / 9, video };
    video.addEventListener('loadedmetadata', () => {
      m.aspect = video.videoWidth / Math.max(1, video.videoHeight);
      if (this.world?.uniforms.tPlay.value === tex) crop(this.world.uniforms.uPlayCrop.value, m.aspect);
      if (this.world?.pieceUniforms.tPlay.value === tex) crop(this.world.pieceUniforms.uPlayCrop.value, m.aspect);
    });
    video.load();
    this.media.set(source.src, m);
    return m;
  }

  /** Warms the textures of every frame that can be opened, one per call, so opening never stutters. */
  private warmQueue: NonNullable<PlaySource>[] | null = null;
  private warmOne() {
    if (!this.warmQueue) this.warmQueue = this.opts.plays.filter((p): p is NonNullable<PlaySource> => p !== null);
    const next = this.warmQueue.shift();
    if (!next) return;
    const m = this.mediaFor(next);
    if (m && next.kind === 'image') this.renderer.initTexture(m.tex);
  }

  private pick() {
    this.hover = { frame: -1, picture: false, piece: false };
    if (!this.world || !this.pointerIn || this.phase !== 'live') return;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    if (this.player.frame >= 0) {
      this.hover.piece = this.raycaster.intersectObject(this.world.piece, false).length > 0;
      return;
    }
    const hit = this.raycaster.intersectObject(this.world.strip, false)[0];
    if (!hit?.uv) return;
    const sx = hit.uv.x + this.pos * PITCH + PITCH / 2;
    const f = Math.floor(sx / PITCH);
    if (f < 0 || f >= this.opts.arts.length) return;
    const lx = sx - f * PITCH;
    const picture = lx > (PITCH - PICTURE.w) / 2 && lx < (PITCH + PICTURE.w) / 2 && Math.abs(hit.uv.y - FILM / 2) < PICTURE.h / 2;
    this.hover = { frame: f, picture, piece: false };
  }

  private introEnd() {
    const lastStep = this.steps[this.steps.length - 1];
    return (lastStep ? lastStep.start + lastStep.move : 0.9) + HOLD;
  }

  private resize() {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.viewW = w;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    // the film is soft by nature: its picture renders at 3/4 scale; grain and edges are drawn at full scale after
    // (the desk too: at full scale, or with multisampling, it drops well under 60 fps on an integrated GPU)
    const rtScale = 0.75;
    const rtW = Math.max(2, Math.floor(w * this.dpr * rtScale));
    const rtH = Math.max(2, Math.floor(h * this.dpr * rtScale));
    this.rt.setSize(rtW, rtH);
    this.inspectRt.setSize(rtW, rtH);
    const u = this.compositeMat.uniforms;
    u.uRes.value.set(Math.floor(w * this.dpr), Math.floor(h * this.dpr));
    u.uPx.value = this.dpr;

    // the strip: about 56% of the height, never wider than the screen allows
    const portrait = h > w;
    this.stripPx = Math.min(h * (portrait ? 0.5 : 0.56), (w * 0.86 * FILM) / PICTURE.w, 680);
    const cy = portrait ? 0.4 : 0.45; // strip centre, from the top
    const visH = (h * FILM) / this.stripPx; // mm visible top to bottom at the front of the drum
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = visH / (2 * tanHalf);
    this.camera.aspect = w / h;
    this.rollView = { dist, cy, w, h, mmPx: this.stripPx / FILM };
    this.camera.position.set(0, 0, dist);
    this.camera.setViewOffset(w, h, 0, (0.5 - cy) * h, w, h);
    this.camera.updateProjectionMatrix();
    u.uLampC.value.set(0.5, 1 - cy);

    const halfW = (visH * (w / h)) / 2;
    this.world?.setDrum(Math.max(halfW * 1.65, 40));
    this.desk?.resize(w, h);

    const mmToPx = this.stripPx / FILM;
    const pxToMm = 1 / mmToPx;
    u.uSharp.value = ((PICTURE.w / 2) * mmToPx) / w;
    // the caption sits under the picture in front, about 190px deep
    const capTop = cy * h + this.stripPx / 2 + 16;
    u.uQuiet.value.set(
      (w / 2 - (PICTURE.w / 2) * mmToPx - 16) / w,
      1 - Math.min(h, capTop + 200) / h,
      (w / 2 + (PICTURE.w / 2) * mmToPx + 16) / w,
      1 - capTop / h,
    );

    // where the frame goes when it is taken out: beside the words on a wide screen, above them on a narrow one
    const narrow = w < 820 || portrait;
    const picW = narrow ? Math.min(w * 0.9, h * 0.62 * 1.5) : Math.min(w * 0.5, h * 0.62 * 1.5);
    const scale = picW / (PICTURE.w * mmToPx);
    const cx = narrow ? w / 2 : w * 0.64;
    // narrow: the frame's top edge sits just under the top bar
    const cyPx = narrow ? 72 + ((picW / PICTURE.w) * FILM) / 2 : h * 0.5;
    const z = dist * (1 - 1 / scale);
    this.pieceTarget.scale = scale;
    this.pieceTarget.rotY = narrow ? 0 : -0.14;
    this.pieceTarget.pos.set(((cx - w / 2) * pxToMm) / scale, ((cy * h - cyPx) * pxToMm) / scale, z);

    this.opts.onLayout({
      stripTop: cy * h - this.stripPx / 2,
      stripBottom: cy * h + this.stripPx / 2,
      frameLeft: w / 2 - (PICTURE.w / 2) * mmToPx,
      frameWidth: PICTURE.w * mmToPx,
      pieceBottom: cyPx + ((picW / PICTURE.w) * FILM) / 2,
      narrow,
    });
  }

  private frame() {
    const now = performance.now() / 1000;
    const rawDt = now - this.last;
    const dt = Math.min(0.05, rawDt);
    this.last = now;
    const cu = this.compositeMat.uniforms;
    cu.uTime.value = now;

    if (!this.world || this.phase === 'loading' || this.phase === 'waiting') {
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear();
      return;
    }
    if (this.phase === 'desk') {
      this.frameDesk(now, dt);
      this.adaptQuality(rawDt);
      return;
    }
    if (this.phase === 'hold' || this.phase === 'thread') {
      this.frameCanister(now, dt);
      this.adaptQuality(rawDt);
      return;
    }

    const sound = this.opts.sound;
    const wu = this.world.uniforms;
    if (this.phase === 'intro') {
      const t = this.frozenAt ?? now - this.introStart;
      const reduced = this.opts.reducedMotion;
      // position: hold, advance, hold, advance...
      let pos = this.steps.length;
      for (let k = 0; k < this.steps.length; k++) {
        const s = this.steps[k];
        if (t < s.start) break;
        if (k > this.stepsStarted) {
          this.stepsStarted = k;
          // each pull of the film jolts the picture; hardest while it is still running fast
          this.glitch = Math.max(this.glitch, k === this.steps.length - 1 ? 0.55 : 0.3 + 0.5 * (1 - k / this.steps.length));
        }
        const p = clamp01((t - s.start) / s.move);
        const ease = k === this.steps.length - 1 ? easeOutQuart(p) : easeInOutCubic(p);
        pos = this.steps.length - k - ease;
        // the click is the frame locking into place
        if (p >= (k === this.steps.length - 1 ? 0.82 : 0.9) && k > this.stepsClicked) {
          this.stepsClicked = k;
          const exposure = this.fromThread ? 1 : smooth(FADE[0], FADE[1], t);
          if (k === this.steps.length - 1) {
            sound.click(1, 0, 0);
            sound.click(0.75, 0.16, 1);
          } else sound.click(0.2 + 0.6 * exposure);
        }
      }
      this.pos = pos;
      const end = this.introEnd();
      const lastStart = this.steps.length ? this.steps[this.steps.length - 1].start : 0;
      if (reduced) {
        cu.uExposure.value = smooth(0, 1.1, t);
        cu.uBlur.value = 0;
        if (t > 0.55 && this.stepsClicked < 0) {
          this.stepsClicked = 0;
          sound.click(0.9, 0, 0);
        }
      } else {
        cu.uExposure.value = this.fromThread ? 1 : smooth(FADE[0], FADE[1], t);
        cu.uBlur.value = 1 - Math.pow(smooth(0.4, lastStart + 0.35, t), 0.75);
      }
      cu.uLeak.value = reduced || this.fromThread ? 0 : 0.5 * smooth(0.4, 1.8, t) * (1 - smooth(2.6, 4.6, t));
      cu.uCollage.value = smooth(FADE[0] + 0.8, FADE[1] + 1.2, t);
      if (t >= end - HOLD + PUSH_WAIT) {
        // the title has landed: push into it
        this.phase = 'push';
        this.pushStart = now;
        this.pos = this.prevPos = this.target = 0;
        this.tweenLanded = true;
        cu.uExposure.value = 1;
        cu.uBlur.value = 0;
        cu.uLeak.value = 0;
        cu.uCollage.value = 1;
      }
    } else if (!this.tweenLanded) {
      const p = this.tweenDur > 0 ? clamp01((now - this.tweenStart) / this.tweenDur) : 1;
      const from = this.tweenFrom;
      const next = from + (this.target - from) * easeInOutCubic(p);
      // frames passed on the way get a lighter click
      const lo = Math.min(this.pos, next);
      const hi = Math.max(this.pos, next);
      for (let k = Math.ceil(lo + 1e-4); k <= Math.floor(hi - 1e-4); k++) {
        if (k !== this.target && k !== Math.round(from)) sound.click(0.45);
      }
      this.pos = next;
      // the click is the frame locking into place, just before it comes to rest
      if (p >= 0.88 && !this.tweenClicked) {
        this.tweenClicked = true;
        sound.click(0.9);
      }
      if (p >= 1) this.tweenLanded = true;
    }

    if (this.phase === 'live') this.warmOne();
    this.updateTitleFilm(now, dt);
    const lift = this.updatePlayer(now, dt);
    const whip = { yaw: 0, vel: 0 };

    // pointer: a small parallax, and the frame under it clears a little
    const k = 1 - Math.exp(-dt * 3.2);
    this.pointerSmooth.lerp(this.pointerIn ? this.pointer : ZERO, k);
    this.camera.rotation.y = -this.pointerSmooth.x * 0.008 + whip.yaw;
    this.camera.rotation.x = this.pointerSmooth.y * 0.006;
    cu.uParallax.value.copy(this.pointerSmooth);
    if (this.phase === 'push') this.updatePush(now);
    if ((this.phase as Phase) === 'desk') {
      // the cut: this very frame is the print on the board
      this.frameDesk(now, dt);
      return;
    }
    if (this.pos !== this.prevPos) this.pick();
    const openable = this.opts.plays[this.target] !== null && this.tweenLanded && this.player.frame < 0;
    const developTo = this.hover.frame === this.target && this.hover.picture && openable ? 1 : 0;
    this.develop = approach(this.develop, developTo, 5, dt);

    // the collage behind is cut from whichever frame is in front
    const front = Math.max(0, Math.round(this.pos));
    if (front !== cu.uSeed.value) {
      cu.uSeed.value = front;
      this.collageCells(front, cu.uCells.value);
    }
    this.glitch *= Math.exp(-dt * 6.5);
    cu.uGlitch.value = this.opts.reducedMotion ? 0 : this.glitch;

    // motion blur along the strip
    const mmToDevicePx = (this.stripPx / FILM) * this.dpr;
    const vel = ((this.pos - this.prevPos) * PITCH * mmToDevicePx * 0.85) / Math.max(dt * 60, 0.5);
    cu.uVel.value = Math.max(-170, Math.min(170, vel + whip.vel)) * (this.opts.reducedMotion ? 0 : 1);
    this.prevPos = this.pos;

    wu.uOffset.value = this.pos;
    wu.uActive.value = this.target;
    wu.uDevelop.value = this.develop;
    if (this.phase === 'live') {
      cu.uCollage.value = 1 - 0.7 * lift;
      cu.uSharp.value = this.sharpBase() + lift * 0.5;
    }
    cu.uInspect.value = 0;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.world.scene, this.camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);

    this.adaptQuality(rawDt);
  }

  /** The cassette on the desk: holding draws the leader out; at full hold it latches and runs into the projector. */
  private frameCanister(now: number, dt: number) {
    const c = this.canister!;
    const cu = this.compositeMat.uniforms;
    const reduced = this.opts.reducedMotion;
    const t = now - this.holdShown;
    if (this.phase === 'hold') {
      if (this.frozenHold !== null) this.holdP = this.frozenHold;
      else this.holdP = clamp01(this.holdP + (this.holding ? dt / (reduced ? 0.5 : HOLD_TIME) : -dt / 0.45));
      this.opts.onHold?.(this.holdP);
      if (this.holdP >= 1 && this.frozenHold === null) {
        this.phase = 'thread';
        this.threadStart = now;
        this.holding = false;
        // the film catches in the gate
        this.opts.sound.click(1, 0, 0);
        this.glitch = 0.6;
        this.opts.onThreaded?.();
      }
    }
    const e = easeInOutCubic(this.holdP);
    const w = this.phase === 'thread' ? clamp01((now - this.threadStart) / (reduced ? 0.45 : THREAD_TIME)) : 0;
    const a = easeInOutCubic(w); // how far the camera has gone from the desk to the gate

    // the desk view: about 112 mm tall around the cassette, wider on a narrow screen
    const rv = this.rollView;
    const aspect = this.camera.aspect;
    const visH = Math.max(112, 96 / aspect);
    const halfW = (visH * aspect) / 2;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.canCam.fov / 2));
    const deskDist = visH / 2 / tanHalf;
    const k = 1 - Math.exp(-dt * 3.2);
    this.pointerSmooth.lerp(this.pointerIn ? this.pointer : ZERO, k);

    // the cassette: at rest it breathes a little; held, it is lifted and turned toward the light;
    // once latched it squares up, so its film runs flat across the screen like the roll
    const g = c.group;
    const idle = reduced ? 0 : 1;
    const slide = Math.min(22, halfW * 0.2); // it moves aside to make room for the film, less on a narrow screen
    const gx = -halfW * 0.16 - e * slide;
    // first it is set down in the light: it comes in from the dark behind, still turning
    const arrive = reduced ? 1 : easeOutQuart(smooth(0.05, 2.1, t));
    g.position.set(gx + (1 - arrive) * 26, Math.sin(t * 0.9) * 1.1 * idle * (1 - a) + e * 5 + (1 - arrive) * 10, e * 18 - (1 - arrive) * 150);
    const turn = 1 - a;
    g.rotation.set(
      (0.05 + 0.03 * Math.sin(t * 0.6) * idle) * turn,
      (-0.3 + 0.07 * Math.sin(t * 0.45) * idle - e * 0.22 + (1 - arrive) * 1.9) * turn,
      0.035 * Math.sin(t * 0.7) * idle * (1 - e),
    );
    g.updateMatrixWorld();
    const lip = c.slit.clone().applyMatrix4(g.matrixWorld);

    // the gate: where the roll's camera sits, relative to this film
    const rollHalfW = (rv.dist * tanHalf * aspect);
    const gate = new THREE.Vector3(lip.x + rollHalfW + 46, g.position.y, lip.z + rv.dist);
    const desk = new THREE.Vector3(this.pointerSmooth.x * 3 * (1 - a), 6 - this.pointerSmooth.y * 2, deskDist * (1 - 0.1 * e));
    const cam = desk.lerp(gate, a);
    this.canCam.aspect = aspect;
    this.canCam.position.copy(cam);
    this.canCam.rotation.set(-Math.atan2(6 - g.position.y * a, deskDist) * (1 - a), 0, 0);
    // the strip's centre settles where the roll's centre sits on screen
    this.canCam.setViewOffset(rv.w, rv.h, 0, (0.5 - rv.cy) * rv.h * a, rv.w, rv.h);
    this.canCam.updateProjectionMatrix();

    // the leader: a short tongue at rest, drawn across as it is held, then fed into the gate,
    // reaching the roll's own speed as the roll takes over
    const reach = halfW * 1.25 - (-halfW * 0.16 - slide); // measured from where the cassette is when fully held
    // fed faster and faster, until it moves exactly as fast as the roll does midway through its first pull
    const count = this.opts.arts.length - 1 + EXTRA;
    const first = introSteps(count)[0];
    const FEED = reduced || !first ? 0 : ((1.5 * PITCH) / first.move) * (reduced ? 0.45 : THREAD_TIME) / 2;
    const feed = FEED * w * w;
    c.setLeader(30 + e * reach + feed, Math.max(e, a));
    // the film behind the leader is the roll itself: line its frames up so that, when the roll takes over,
    // every frame on screen is the one the roll puts there. Past them, toward the tongue, it is leader.
    const lEnd = 30 + reach + FEED;
    const u0 = LEADER_MAX - lEnd + rollHalfW + 46;
    const lu = c.leaderUniforms;
    lu.uOffset.value = count - 0.5 - u0 / PITCH; // the roll takes over half a frame into its first pull
    lu.uFogFrom.value = count + Math.ceil(rollHalfW / PITCH) + 1;
    lu.uLit.value = 1 - a; // lit like the roll by the time it gets there

    // the picture: out of the dark once, soft at first; after the latch it goes soft again with speed
    cu.uExposure.value = smooth(0.0, 1.1, t); // the lamp comes up as it arrives
    cu.uBlur.value = Math.min(1, (1 - smooth(0.3, 1.8, t)) * 0.7 * idle + smooth(0.25, 0.7, w) * 0.75 * idle - smooth(0.7, 1, w) * 0.35 * idle);
    cu.uCollage.value = 0;
    cu.uLeak.value = 0;
    cu.uSharp.value = 1 + (this.sharpBase() - 1) * a;
    cu.uParallax.value.copy(this.pointerSmooth);
    const mmPx = (rv.w / (halfW * 2)) * (1 - a) + rv.mmPx * a;
    const filmStep = feed - this.threadFeed - (cam.x - this.threadCamX);
    this.threadFeed = feed;
    this.threadCamX = cam.x;
    cu.uVel.value = reduced || w === 0 ? 0 : Math.max(-170, Math.min(170, (-filmStep * mmPx * this.dpr) / Math.max(dt * 60, 0.5)));
    cu.uLampC.value.set(0.42 + 0.08 * a, 0.53 + (1 - rv.cy - 0.53) * a);
    this.glitch *= Math.exp(-dt * 6.5);
    cu.uGlitch.value = reduced ? 0 : this.glitch;
    cu.uInspect.value = 0;

    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(c.scene, this.canCam);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);

    if (w >= 1) {
      // in the gate: the roll takes over mid-run, already lit, with the jolt of a splice
      this.threadFeed = 0;
      this.threadCamX = 0;
      this.canCam.clearViewOffset();
      this.resize();
      this.fromThread = true;
      this.begin();
      this.glitch = 0.25;
    }
  }
  private threadFeed = 0;
  private threadCamX = 0;
  private rollView = { dist: 1, cy: 0.45, w: 1, h: 1, mmPx: 1 };
  /** The roll took over from the cassette while moving: no fade from black. */
  private fromThread = false;

  // ---------- the desk ----------

  /** The roll's camera moves in on the title frame until its picture fills the screen. */
  private updatePush(now: number) {
    const cu = this.compositeMat.uniforms;
    const rv = this.rollView;
    const p = this.opts.reducedMotion ? 1 : clamp01((now - this.pushStart) / PUSH);
    const e = easeInOutCubic(p);
    const fill = Math.min(PICTURE.h, PICTURE.w / this.camera.aspect) * 0.94; // mm of picture visible, top to bottom
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.camera.position.z = THREE.MathUtils.lerp(rv.dist, fill / (2 * tanHalf), e);
    this.camera.rotation.set(0, 0, 0);
    this.camera.setViewOffset(rv.w, rv.h, 0, (0.5 - rv.cy) * rv.h * (1 - e), rv.w, rv.h);
    this.camera.updateProjectionMatrix();
    cu.uSharp.value = this.sharpBase() + e * 2;
    cu.uCollage.value = 1 - e;
    cu.uParallax.value.set(0, 0);
    cu.uLampC.value.set(0.5, THREE.MathUtils.lerp(1 - rv.cy, 0.5, e));
    if (p >= 1) {
      // the same picture, now a print pinned to the board: the camera pulls back off it
      this.phase = 'desk';
      this.renderer.shadowMap.needsUpdate = true;
      this.resize();
      this.desk!.reveal(fill / PICTURE.h, this.opts.reducedMotion ? 0.001 : REVEAL);
      this.glitch = Math.max(this.glitch, 0.3);
    }
  }

  private frameDesk(now: number, dt: number) {
    const d = this.desk!;
    const cu = this.compositeMat.uniforms;
    // the shadows only need drawing again when a cassette moves
    if (d.update(dt, this.pointerIn && !this.opening && !d.busy ? this.pointer : ZERO, now)) this.renderer.shadowMap.needsUpdate = true;
    // the view drifts with the pointer, so what is under it can change while it stands still
    if (this.pointerIn && this.deskReady && !this.opening && !d.busy && !d.inspecting && !d.revealing) {
      const h = d.pick(this.pointer);
      const same = (a: DeskHit, b: DeskHit) => JSON.stringify(a) === JSON.stringify(b);
      if (!same(h, this.deskHitNow)) {
        this.deskHitNow = h;
        d.hover(h);
        this.opts.onDeskHit?.();
      }
    }
    if (d.takeClick()) this.opts.sound.click(0.95, 0, 0); // the tape seats in the deck, or comes out of it
    if (!this.deskReady && !d.revealing) {
      this.deskReady = true;
      this.opts.onIntroDone();
    }
    const op = this.opening;
    if (op) {
      op.t += dt;
      // the page plays once the tape is in and the camera has gone into the picture
      if (!op.told && (this.opts.reducedMotion || d.played)) {
        op.told = true;
        this.opts.onOpened?.(op.frame);
      }
    }
    const inspectT = d.inspectT;
    cu.uExposure.value = 1;
    // just after the cut the eye is still on the soft projected frame: the print comes into focus
    // a touch of softness always: it smooths the edges of wood and metal for free, where multisampling would cost frames
    cu.uBlur.value = Math.max(0.018 + 0.1 * (1 - smooth(0, 0.3, d.revealT)), 0.56 * inspectT);
    cu.uInspect.value = inspectT;
    cu.uCollage.value = 0;
    cu.uLeak.value = 0;
    cu.uSharp.value = 2;
    cu.uVel.value = 0;
    cu.uLampC.value.set(0.5, 0.5);
    cu.uParallax.value.set(0, 0);
    this.glitch *= Math.exp(-dt * 6.5);
    cu.uGlitch.value = this.opts.reducedMotion ? 0 : this.glitch;
    if (this.covered) return; // the page is over everything
    d.camera.layers.set(0);
    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.clear();
    this.renderer.render(d.scene, d.camera);
    if (inspectT > 0.0005) {
      const prevBg = d.scene.background;
      d.scene.background = null;
      d.camera.layers.set(1);
      this.renderer.setRenderTarget(this.inspectRt);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      this.renderer.render(d.scene, d.camera);
      d.camera.layers.set(0);
      d.scene.background = prevBg;
    }
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.compositeScene, this.quadCam);
  }

  /** What is under the pointer on the desk. */
  get deskHit() {
    return this.deskHitNow;
  }

  get deskView(): DeskView {
    return this.desk?.view ?? 'desk';
  }

  get onDesk() {
    return this.phase === 'desk' && this.deskReady;
  }

  get deskInspecting(): InspectItem | null {
    return this.desk?.inspecting ?? null;
  }

  setDeskView(v: DeskView) {
    if (!this.onDesk || this.opening || this.desk?.inspecting) return;
    this.desk!.setView(v);
  }

  inspectDesk(item: InspectItem | null) {
    if (!this.onDesk || this.opening) return false;
    if (this.desk!.inspecting === item) return false;
    this.desk!.inspect(item);
    this.deskHitNow = null;
    this.desk!.hover(null);
    this.opts.sound.click(item ? 0.72 : 0.55);
    this.renderer.shadowMap.needsUpdate = true;
    return true;
  }

  /** Brings a cassette up as if the pointer were on it (for the keyboard), or none. */
  deskFocus(frame: number | null) {
    if (!this.onDesk || this.opening || this.desk?.inspecting) return;
    this.deskHitNow = frame === null ? null : { kind: 'tape', frame };
    this.desk!.hover(this.deskHitNow);
  }

  /** Takes a tape out of the rack and puts it in the television; its page plays once it is in. */
  openDesk(frame: number, from: 'tape' | 'print' = 'tape') {
    if (!this.onDesk || this.opening || this.desk?.inspecting || this.desk?.busy) return false;
    const d = this.desk!;
    d.hover(null);
    this.deskHitNow = null;
    d.lift(frame, true, from);
    if (!d.busy) return false;
    this.opening = { frame, t: 0, told: false };
    if (from === 'tape') this.opts.sound.click(0.4, 0, 1); // drawn out of the rack
    return true;
  }

  /** Where the picture of the tape or print being played sits on the canvas (0..1), or null. */
  deskPictureRect() {
    if (!this.onDesk) return null;
    const r = this.desk!.pictureRect();
    this.desk!.handOver();
    return r;
  }

  /** Turns the thing being inspected (a drag, in pixels). */
  spinInspect(dx: number, dy: number) {
    if (!this.desk?.inspecting) return;
    this.desk.spin(dx * 0.008, dy * 0.008);
  }

  /** The page covers the desk: stop drawing it. */
  setCovered(on: boolean) {
    this.covered = on;
  }

  /** Puts the cassette back. */
  closeDesk() {
    const op = this.opening;
    if (!op) return;
    this.covered = false;
    this.desk!.lift(op.frame, false);
    this.desk!.hover(null);
    this.deskHitNow = null;
    this.opening = null;
  }

  private sharpBase() {
    return ((PICTURE.w / 2) * (this.stripPx / FILM)) / this.viewW;
  }

  /** The introduction plays in the title frame while it is in front. */
  private updateTitleFilm(now: number, dt: number) {
    const src = this.opts.introVideo;
    const m = src ? this.media.get(src) : undefined;
    if (!m?.video || !this.world) return;
    const onTitle = this.titleSince >= 0 && this.target === 0 && (this.phase === 'intro' || this.tweenLanded);
    const want = (onTitle && now - this.titleSince > 0.05) || this.player.frame === 0;
    if (want && m.video.paused) {
      void m.video.play().catch(() => undefined);
      this.applyVideoSound();
    }
    this.titleMix = approach(this.titleMix, want && m.video.readyState >= 2 ? 1 : 0, 3, dt);
    this.world.uniforms.uPlayMix.value = this.titleMix;
    if (!want && this.titleMix < 0.01 && !m.video.paused) m.video.pause();
    if (!onTitle && this.target !== 0) this.titleSince = -1;
    else if (this.target === 0 && this.tweenLanded && this.titleSince < 0 && this.phase === 'live') this.titleSince = now;
  }

  /** The frame taken out: lifted from the roll, turned, brought forward, then projected. Returns 0..1 how far out it is. */
  private updatePlayer(now: number, dt: number) {
    const w = this.world!;
    const pl = this.player;
    if (pl.frame < 0) {
      w.strip.position.set(0, 0, 0);
      w.uniforms.uDim.value = 0;
      return 0;
    }
    const reduced = this.opts.reducedMotion;
    pl.p = clamp01(pl.p + (pl.dir * dt) / (reduced ? 0.25 : pl.dir > 0 ? LIFT : RETURN));
    const e = easeInOutCubic(pl.p);
    const arc = Math.sin(Math.PI * e) * (reduced ? 0 : 1);
    const tgt = this.pieceTarget;
    const piece = w.piece;
    piece.position.set(tgt.pos.x * e, tgt.pos.y * e + arc * 9, tgt.pos.z * e);
    // held by its edges: it tips back as it comes up, then settles facing the viewer
    const tilt = pl.dir >= 0 ? this.pointerSmooth.x * 0.05 : 0;
    piece.rotation.set(arc * 0.32 - this.pointerSmooth.y * 0.03 * e, tgt.rotY * e + tilt * e, -arc * 0.05);

    // the roll sinks back into the dark
    w.strip.position.set(0, -e * 18, -e * 70);
    w.uniforms.uDim.value = e * 0.82;
    w.uniforms.uCutAmt.value = smooth(0.02, 0.12, pl.p);
    const pu = w.pieceUniforms;
    pu.uLit.value = e;

    // once it is out, the picture clears and starts to play
    if (pl.dir > 0 && pl.p > 0.72 && pl.playAt < 0) {
      pl.playAt = now;
      if (pl.media?.video) {
        void pl.media.video.play().catch(() => undefined);
        this.applyVideoSound();
      }
      this.opts.sound.click(0.55, 0.05, 1);
      this.glitch = Math.max(this.glitch, 0.45);
    }
    const clearTo = pl.dir > 0 && pl.playAt >= 0 ? 1 : 0;
    pl.clear = approach(pl.clear, clearTo, pl.dir > 0 ? 3.2 / CLEAR : 7, dt);
    pu.uPlayClear.value = pl.clear;
    pu.uPlayMix.value = pl.media ? Math.max(pl.clear, pl.frame === 0 ? this.titleMix : 0) : 0;

    // a screenshot plays as a slow pan across the page, like a camera moving over it
    if (pl.media && !pl.media.video && pl.playAt >= 0) {
      const t = (now - pl.playAt) / PAN_PERIOD;
      const sweep = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
      const zoom = 0.9 + 0.08 * (0.5 + 0.5 * Math.cos(t * Math.PI * 2 * 0.5));
      crop(pu.uPlayCrop.value, pl.media.aspect, 0.5 + (sweep - 0.5) * 0.4, sweep * 0.8 + 0.1, reduced ? 1 : zoom);
    }

    if (pl.dir < 0 && pl.p <= 0) {
      piece.visible = false;
      w.uniforms.uCut.value = -1;
      w.uniforms.uCutAmt.value = 0;
      if (pl.media?.video && pl.frame !== 0) pl.media.video.pause();
      this.player = { frame: -1, p: 0, dir: 0, clear: 0, playAt: -1, media: null };
      this.applyVideoSound();
    }
    return e;
  }

  /** Lowers the render scale when frames run slow, so the film never stutters. */
  private adaptQuality(rawDt: number) {
    if (this.phase === 'loading' || this.phase === 'waiting' || rawDt > 0.25) return; // tab switches don't count
    this.frameEma += (rawDt - this.frameEma) * 0.05;
    if (this.frameEma > 1 / 52 && this.dpr > 0.75) {
      this.slowFor += rawDt;
      if (this.slowFor > 1.2) {
        this.dpr = Math.max(0.75, this.dpr * 0.85);
        this.slowFor = 0;
        this.frameEma = 1 / 60;
        this.resize();
      }
    } else this.slowFor = 0;
  }

  /** Pictures for the collage: a project frame uses its own screenshot; a title card mixes the projects. */
  private collageCells(frame: number, out: THREE.Vector3) {
    const n = this.opts.arts.length;
    const c = Math.max(1, this.opts.cycle);
    const cell = frame < n ? frame : 1 + ((frame - n) % c);
    if (this.opts.arts[cell]?.type === 'image') out.set(cell, cell, cell);
    else out.set(1 + (frame % c), 1 + ((frame + 1) % c), 1 + ((frame + 2) % c));
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    for (const m of this.media.values()) {
      m.video?.pause();
      m.video?.removeAttribute('src');
      m.tex.dispose();
    }
    this.world?.dispose();
    this.canister?.dispose();
    this.desk?.dispose();
    this.rt.dispose();
    this.inspectRt.dispose();
    this.compositeMat.dispose();
    this.quad.dispose();
    this.renderer.dispose();
  }
}
