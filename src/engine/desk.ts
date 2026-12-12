import * as THREE from 'three';
import { CELL, drawCard, type FrameArt } from './world';

// The desk the roll lands on. Millimetres, y up, the desk's top at y = 0, the wall at z = -500.
// Up on the wall: a cork board of prints. In the middle: a card-file cabinet with its drawer
// pulled out, full of film cassettes, one per project, and a slide viewer that shows the
// one under the pointer. In front: a notebook and loose paper with notes in pen and pencil.

const SERIF = '"Instrument Serif", Georgia, serif';
const MONO = '"Geist Mono", ui-monospace, monospace';
const HAND = '"Caveat", "Segoe Print", cursive';

export interface DeskItem {
  frame: number;
  title: string;
  /** Printed small on the cassette, under the title. */
  line: string;
  art: FrameArt;
}

export interface DeskNotes {
  /** One line per project for the notebook: [title, what it is]. */
  projects: [string, string][];
  about: string[];
  contactLabel: string;
  contactHref: string;
}

export type DeskView = 'board' | 'desk' | 'notes';
export type InspectItem = 'notebook' | 'sheet';
export type DeskHit =
  | { kind: 'tape' | 'print'; frame: number }
  | { kind: 'note'; href: string }
  | { kind: 'inspect'; item: InspectItem }
  | null;

export interface Desk {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Textures to upload ahead of time. */
  textures: THREE.Texture[];
  view: DeskView;
  readonly inspecting: InspectItem | null;
  readonly inspectT: number;
  resize(w: number, h: number): void;
  setView(v: DeskView): void;
  inspect(item: InspectItem | null): void;
  /** Starts the camera on the name print, at the size the roll's title frame had (`fill`: visible height / picture height), and pulls back. */
  reveal(fill: number, duration: number): void;
  /** True while the reveal runs. */
  revealing: boolean;
  /** 0..1 through the reveal (1 when there is none). */
  revealT: number;
  pick(ndc: THREE.Vector2 | null): DeskHit;
  hover(hit: DeskHit): void;
  /** Takes a cassette (or print) up; `open` false puts it back. */
  lift(frame: number, open: boolean, kind?: 'tape' | 'print'): void;
  /** True while a tape is going into the television or coming out. */
  readonly busy: boolean;
  /** True once the tape is in and the camera is in its picture, or the print is up close. */
  readonly played: boolean;
  /** Set once the tape clicks home (or is ejected); read and cleared by the engine. */
  takeClick(): boolean;
  /** The page has taken the picture: a print leaves the room with it (it comes back when ejected). */
  handOver(): void;
  /** Where the picture being played sits in the view (0..1, from the top left), or null. */
  pictureRect(): { x: number; y: number; w: number; h: number } | null;
  /** Turns the inspected thing by a pointer drag, in radians. */
  spin(dx: number, dy: number): void;
  /** Moves things along; true when something that casts a shadow moved. */
  update(dt: number, pointer: THREE.Vector2, now: number): boolean;
  dispose(): void;
}

// ---------- small helpers ----------

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function rng(seed: number) {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A line drawn by hand: it wobbles a little and the pressure varies. */
function handLine(g: CanvasRenderingContext2D, pts: [number, number][], r: () => number, width = 2.4, passes = 1) {
  for (let p = 0; p < passes; p++) {
    g.lineWidth = width * (0.8 + r() * 0.4);
    g.beginPath();
    pts.forEach(([x, y], i) => {
      const j = (v: number) => v + (r() - 0.5) * width * 0.9;
      if (i === 0) g.moveTo(j(x), j(y));
      else {
        const [px, py] = pts[i - 1];
        g.quadraticCurveTo(j((px + x) / 2 + (r() - 0.5) * 4), j((py + y) / 2 + (r() - 0.5) * 4), j(x), j(y));
      }
    });
    g.stroke();
  }
}

/** Handwriting: each word sits a little off the line and at its own small angle. */
function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, r: () => number, weight = 400) {
  g.font = `${weight} ${size}px ${HAND}`;
  let cx = x;
  for (const word of text.split(' ')) {
    g.save();
    g.translate(cx, y + (r() - 0.5) * size * 0.06);
    g.rotate((r() - 0.5) * 0.035);
    g.fillText(word, 0, 0);
    g.restore();
    cx += g.measureText(word + ' ').width;
  }
  return cx;
}

/** Fine paper: warm, with fibres and a little uneven tone. */
function paper(g: CanvasRenderingContext2D, w: number, h: number, base: string, seed: number) {
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < (w * h) / 220; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(90,70,40,0.05)' : 'rgba(255,255,255,0.06)';
    g.fillRect(r() * w, r() * h, 1 + r() * 2, 1);
  }
  const tone = g.createRadialGradient(w * 0.4, h * 0.35, 0, w / 2, h / 2, Math.max(w, h) * 0.8);
  tone.addColorStop(0, 'rgba(255,250,235,0.0)');
  tone.addColorStop(1, 'rgba(120,90,50,0.16)');
  g.fillStyle = tone;
  g.fillRect(0, 0, w, h);
}

function cover(g: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number) {
  const a = img.width / img.height;
  let sw = img.width;
  let sh = img.height;
  if (a > w / h) sw = sh * (w / h);
  else sh = sw / (w / h);
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

// ---------- surfaces ----------

function drawWood(w: number, h: number, seed: number, base = '#3b2416', stains: [number, number][] = []) {
  const [c, g] = canvas(w, h);
  const r = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  // long grain, with the slow waves of a walnut board
  for (let i = 0; i < 520; i++) {
    const y = r() * h;
    const dark = r() < 0.55;
    g.strokeStyle = dark ? `rgba(18,9,3,${0.1 + r() * 0.22})` : `rgba(122,80,46,${0.06 + r() * 0.16})`;
    g.lineWidth = 0.5 + r() * (dark ? 2.6 : 1.6);
    g.beginPath();
    const amp = 3 + r() * 10;
    const fr = 0.002 + r() * 0.003;
    const ph = r() * 6;
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += 24) g.lineTo(x, y + Math.sin(x * fr + ph) * amp + Math.sin(x * fr * 3.1 + ph * 2) * amp * 0.25);
    g.stroke();
  }
  // knots: tight rings the grain bends around
  for (let k = 0; k < 3; k++) {
    const kx = r() * w;
    const ky = r() * h;
    for (let i = 1; i < 14; i++) {
      g.strokeStyle = `rgba(20,10,4,${0.22 - i * 0.012})`;
      g.lineWidth = 1.2;
      g.beginPath();
      g.ellipse(kx, ky, i * 7, i * 2.6, 0, 0, Math.PI * 2);
      g.stroke();
    }
  }
  // fine pores
  for (let i = 0; i < (w * h) / 60; i++) {
    g.fillStyle = `rgba(10,5,2,${0.08 + r() * 0.1})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 3, 0.8);
  }
  // wear: a few scratches and a lighter patch where hands rest
  g.strokeStyle = 'rgba(200,160,120,0.08)';
  for (let i = 0; i < 40; i++) {
    const x = r() * w;
    const y = r() * h;
    const a = (r() - 0.5) * 0.8;
    const l = 20 + r() * 120;
    g.lineWidth = 0.6;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  // a cup was put down here more than once
  for (const [sx, sy] of stains) {
    for (let i = 0; i < 2; i++) {
      g.strokeStyle = `rgba(30,14,4,${0.32 - i * 0.12})`;
      g.lineWidth = 3 + r() * 3;
      g.beginPath();
      g.ellipse(sx + i * 18, sy - i * 10, 52 + r() * 3, 52 + r() * 3, 0, 0.2 + i, Math.PI * 1.7 + i);
      g.stroke();
    }
  }
  return c;
}

function drawCork(w: number, h: number) {
  const [c, g] = canvas(w, h);
  const r = rng(91);
  g.fillStyle = '#8b6440';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < (w * h) / 9; i++) {
    const v = r();
    g.fillStyle = v < 0.45 ? `rgba(60,36,16,${0.2 + r() * 0.35})` : v < 0.8 ? `rgba(176,132,86,${0.2 + r() * 0.3})` : `rgba(40,22,8,${0.4 + r() * 0.3})`;
    const s = 1 + r() * (v > 0.95 ? 5 : 2.4);
    g.fillRect(r() * w, r() * h, s, s * (0.6 + r() * 0.8));
  }
  // old pin holes
  for (let i = 0; i < 120; i++) {
    g.fillStyle = 'rgba(25,12,4,0.55)';
    g.beginPath();
    g.arc(r() * w, r() * h, 1.2 + r() * 1.2, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

function drawPlaster(w: number, h: number) {
  const [c, g] = canvas(w, h);
  const r = rng(17);
  g.fillStyle = '#2b2018';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,220,180,0.035)';
    const s = 2 + r() * 14;
    g.beginPath();
    g.arc(r() * w, r() * h, s, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/** The soft shadow a thin thing casts on what it is pinned to or lying on. */
function drawShadow() {
  const [c, g] = canvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return c;
}

// ---------- pictures ----------

type Pic = HTMLImageElement | HTMLCanvasElement;

function artCanvas(art: FrameArt, images: Map<string, HTMLImageElement>) {
  const [c, g] = canvas(CELL.w, CELL.h);
  if (art.type === 'card') drawCard(g, art, 0, 0);
  else {
    const img = images.get(art.src);
    if (img) cover(g, img, 0, 0, CELL.w, CELL.h);
  }
  return c;
}

/** A print with a cream border, a little faded and yellowed with age. */
function drawPrint(pic: Pic, seed: number) {
  const b = 40;
  const [c, g] = canvas(CELL.w + b * 2, CELL.h + b * 2);
  paper(g, c.width, c.height, '#e9e0cc', seed);
  g.drawImage(pic, b, b, CELL.w, CELL.h);
  g.fillStyle = 'rgba(255, 214, 160, 0.1)';
  g.fillRect(b, b, CELL.w, CELL.h);
  const r = rng(seed);
  // a crease across one corner
  g.strokeStyle = 'rgba(255,255,255,0.18)';
  g.lineWidth = 2;
  g.beginPath();
  const cx = r() < 0.5 ? 0 : c.width;
  g.moveTo(cx, c.height * (0.75 + r() * 0.2));
  g.lineTo(Math.abs(cx - c.width * (0.12 + r() * 0.1)), c.height);
  g.stroke();
  return c;
}

/** A cut length of negative: orange base, sprocket holes, the pictures in reverse. */
function drawNegative(pics: Pic[]) {
  const [c, g] = canvas(1400, 230);
  g.fillStyle = '#9a4f22';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = 'rgba(40,14,2,0.5)';
  for (let x = 14; x < c.width; x += 44) {
    g.fillRect(x, 12, 24, 22);
    g.fillRect(x, c.height - 34, 24, 22);
  }
  pics.forEach((p, i) => {
    const x = 20 + i * 345;
    g.save();
    g.drawImage(p, x, 46, 318, 138);
    g.globalCompositeOperation = 'difference';
    g.fillStyle = '#ffffff';
    g.fillRect(x, 46, 318, 138);
    g.globalCompositeOperation = 'multiply';
    g.fillStyle = '#e07a35';
    g.fillRect(x, 46, 318, 138);
    g.restore();
  });
  g.fillStyle = 'rgba(255,190,120,0.75)';
  g.font = `500 14px ${MONO}`;
  pics.forEach((_, i) => g.fillText(`${12 + i}  ▸${12 + i}A`, 40 + i * 345, 205));
  return c;
}

// ---------- the tapes and the television ----------

/** A video tape, in millimetres: 187 long, 103 deep, 25 thick. */
const TAPE = { w: 187, d: 103, h: 25 };
/** How long putting a tape in the television takes, up to the page appearing (seconds). */
export const PLAY_TIME = 2.35;
/** How long a print takes to come down off the board and up to the eye (seconds). */
export const PRINT_TIME = 1.05;

/** A strip of masking tape, torn at both ends, stuck on a little crooked. */
function maskingTape(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rot: number, r: () => number) {
  g.save();
  g.translate(x + w / 2, y + h / 2);
  g.rotate(rot);
  g.beginPath();
  const tear = (x0: number, top: number, bottom: number, dir: number) => {
    const n = 9;
    for (let i = 0; i <= n; i++) {
      const yy = top + ((bottom - top) * i) / n;
      g.lineTo(x0 + dir * (r() * 7 - 2), yy);
    }
  };
  g.moveTo(-w / 2, -h / 2);
  g.lineTo(w / 2, -h / 2);
  tear(w / 2, -h / 2, h / 2, 1);
  g.lineTo(-w / 2, h / 2);
  tear(-w / 2, h / 2, -h / 2, -1);
  g.closePath();
  g.fillStyle = '#e2d3ac';
  g.fill();
  g.clip();
  // the crepe of masking tape: fine lengthwise wrinkles and a little translucency at the edges
  for (let i = 0; i < 260; i++) {
    g.strokeStyle = `rgba(${r() < 0.5 ? '120,95,50' : '255,250,230'},${0.05 + r() * 0.08})`;
    g.lineWidth = 0.6 + r();
    const yy = -h / 2 + r() * h;
    g.beginPath();
    g.moveTo(-w / 2, yy);
    g.lineTo(w / 2, yy + (r() - 0.5) * 3);
    g.stroke();
  }
  const edge = g.createLinearGradient(0, -h / 2, 0, h / 2);
  edge.addColorStop(0, 'rgba(70,50,20,0.22)');
  edge.addColorStop(0.12, 'rgba(70,50,20,0)');
  edge.addColorStop(0.88, 'rgba(70,50,20,0)');
  edge.addColorStop(1, 'rgba(70,50,20,0.25)');
  g.fillStyle = edge;
  g.fillRect(-w / 2, -h / 2, w, h);
  g.restore();
}

/** Writing in felt-tip pen: a little heavier where the pen paused. */
function pen(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, r: () => number, maxW: number) {
  g.font = `600 ${size}px ${HAND}`;
  while (g.measureText(text).width > maxW && size > 20) g.font = `600 ${(size -= 4)}px ${HAND}`;
  g.fillStyle = '#1c2236';
  g.save();
  g.translate(x, y);
  g.rotate((r() - 0.5) * 0.03);
  g.fillText(text, 0, 0);
  // a second, slightly offset pass where the ink pooled
  g.globalAlpha = 0.35;
  g.fillText(text, 0.8, 0.6);
  g.restore();
  g.globalAlpha = 1;
}

/** Black moulded plastic, faintly textured. */
function plastic(g: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const r = rng(seed);
  g.fillStyle = '#161412';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < (w * h) / 40; i++) {
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.1)';
    g.fillRect(r() * w, r() * h, 1.5, 1.5);
  }
}

/** The end that faces out of the rack: the label in pen on masking tape, or nothing. */
function drawSpine(title: string | null, channel: number, seed: number) {
  const [c, g] = canvas(1496, 200);
  plastic(g, 1496, 200, seed);
  const r = rng(seed);
  // moulded grip ridges at both ends
  g.fillStyle = 'rgba(255,255,255,0.05)';
  for (let x = 24; x < 150; x += 18) g.fillRect(x, 30, 6, 140);
  for (let x = 1346; x < 1472; x += 18) g.fillRect(x, 30, 6, 140);
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(170, 22, 1156, 156); // the recess the label sits in
  if (title === null) return c;
  maskingTape(g, 200 + r() * 30, 42, 1060 - r() * 40, 120, (r() - 0.5) * 0.025, r);
  pen(g, title, 250, 136, 104, r, 800);
  g.font = `600 52px ${HAND}`;
  g.fillStyle = 'rgba(28,34,54,0.8)';
  g.fillText(`ch ${channel}`, 1110, 126);
  return c;
}

/** The big face: the window onto the two spools, and the same name in pen on a short piece of tape. */
function drawTapeFace(title: string | null, seed: number) {
  const [c, g] = canvas(1122, 618); // 187 : 103
  plastic(g, 1122, 618, seed + 5);
  const r = rng(seed + 9);
  g.fillStyle = '#060505';
  g.fillRect(330, 330, 460, 150);
  for (const [x, rad] of [
    [440, 120],
    [680, 70],
  ] as const) {
    g.fillStyle = '#2b2520';
    g.beginPath();
    g.arc(x, 405, rad * 0.62, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#d9d2c4';
    g.beginPath();
    g.arc(x, 405, 24, 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(255,255,255,0.1)';
  g.lineWidth = 3;
  g.strokeRect(330, 330, 460, 150);
  if (title) {
    maskingTape(g, 260, 120, 600, 120, (r() - 0.5) * 0.06, r);
    pen(g, title, 300, 205, 86, r, 520);
  }
  return c;
}

/** The television's picture: what the tape would show, through curved glass with scan lines. */
function drawTv(pic: Pic | null) {
  const [c, g] = canvas(800, 600);
  if (pic) cover(g, pic, 0, 0, 800, 600);
  else {
    g.fillStyle = '#2a2c2a';
    g.fillRect(0, 0, 800, 600);
  }
  g.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < 600; y += 4) g.fillRect(0, y, 800, 1.6);
  const v = g.createRadialGradient(400, 300, 180, 400, 300, 520);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(0,0,0,0.65)');
  g.fillStyle = v;
  g.fillRect(0, 0, 800, 600);
  return c;
}

/** The amber display under the screen. */
function drawDisplay(text: string) {
  const [c, g] = canvas(256, 80);
  g.fillStyle = '#0d0a08';
  g.fillRect(0, 0, 256, 80);
  g.font = `500 40px ${MONO}`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(255,170,70,0.9)';
  g.shadowBlur = 10;
  g.fillStyle = '#ffb35a';
  g.fillText(text, 128, 42);
  return c;
}

/** A speaker grille: rows of punched holes. */
function drawGrille() {
  const [c, g] = canvas(256, 512);
  g.fillStyle = '#2a241f';
  g.fillRect(0, 0, 256, 512);
  g.fillStyle = '#0c0a08';
  for (let y = 16; y < 500; y += 16) for (let x = 16 + ((y / 16) % 2) * 8; x < 245; x += 16) {
    g.beginPath();
    g.arc(x, y, 4, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

// ---------- the desk ----------


/** Where things are. */
const BOARD = { x: 0, y: 560, w: 920, h: 580, z: -486 };
const NAME = { x: 0, y: 590, w: 270 }; // the name print; the reveal starts on it
const RACK_X = -95;
/** The picture inside a print's border, as a share of the print. */
const PRINT_PIC = { w: 1024 / 1104, h: 683 / 763 };
const TV = new THREE.Vector3(395, 0, -120);
const TV_YAW = -0.42;
const LAMP_BULB = new THREE.Vector3(-470, 400, 40);

export async function createDesk(items: DeskItem[], notes: DeskNotes, reducedMotion = false): Promise<Desk> {
  await Promise.all(
    [`400 40px ${HAND}`, `600 40px ${HAND}`, `400 40px ${SERIF}`, `500 40px ${MONO}`, `400 40px ${MONO}`].map((f) => document.fonts.load(f).catch(() => undefined)),
  );
  const images = new Map<string, HTMLImageElement>();
  await Promise.all(
    items.map(async (it) => {
      if (it.art.type !== 'image' || images.has(it.art.src)) return;
      const img = new Image();
      img.src = it.art.src;
      try {
        await img.decode();
        images.set(it.art.src, img);
      } catch {
        /* a missing picture leaves its print blank */
      }
    }),
  );
  const pics = new Map(items.map((it) => [it.frame, artCanvas(it.art, images)]));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 5, 8000);
  const disposables: { dispose(): void }[] = [];
  const textures: THREE.Texture[] = [];
  const keep = <T extends { dispose(): void }>(d: T) => (disposables.push(d), d);
  // a phone has far less memory for pictures than a laptop: there every large one goes up at half size
  const lowMemory =
    window.matchMedia('(pointer: coarse)').matches || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  const shrink = (c: HTMLCanvasElement) => {
    if (!lowMemory || Math.max(c.width, c.height) <= 512) return c;
    const [h, g] = canvas(Math.round(c.width / 2), Math.round(c.height / 2));
    g.drawImage(c, 0, 0, h.width, h.height);
    return h;
  };
  const tex = (c: HTMLCanvasElement, aniso = 8) => {
    const t = keep(new THREE.CanvasTexture(shrink(c)));
    t.anisotropy = aniso;
    textures.push(t);
    return t;
  };
  const std = (o: THREE.MeshStandardMaterialParameters) => keep(new THREE.MeshStandardMaterial(o));
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], parent: THREE.Object3D = scene, cast = true, receive = true) => {
    keep(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  };
  const between = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, parent: THREE.Object3D = scene) => {
    const d = b.clone().sub(a);
    const m = add(new THREE.CylinderGeometry(r, r, d.length(), 20), mat, parent);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  const shadowTex = tex(drawShadow(), 1);
  const shadowMat = keep(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
  const softShadow = (w: number, h: number, parent: THREE.Object3D, z: number, dx = 4, dy = -6) => {
    const s = add(new THREE.PlaneGeometry(w * 1.12, h * 1.14), shadowMat, parent, false, false);
    s.position.set(dx, dy, z);
    return s;
  };
  const pickables = new Map<THREE.Object3D, NonNullable<DeskHit>>();

  // ----- light: a desk lamp over the drawer, a softer light on the board, very little else -----
  scene.add(keep(new THREE.AmbientLight(0xffe2bd, 0.3)));
  scene.add(keep(new THREE.HemisphereLight(0xffe0b8, 0x2a1a10, 0.55)));
  const lamp = keep(new THREE.SpotLight(0xffcf8f, 6.5, 0, 0.95, 0.8, 0));
  lamp.position.copy(LAMP_BULB);
  lamp.target.position.set(20, 0, 40);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1536, 1536);
  lamp.shadow.camera.near = 40;
  lamp.shadow.camera.far = 1400;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.6;
  lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  const boardLight = keep(new THREE.SpotLight(0xffd7a3, 3.6, 0, 0.62, 0.9, 0));
  boardLight.position.set(120, 1300, 500);
  boardLight.target.position.set(0, 560, -490);
  scene.add(boardLight, boardLight.target);
  const warmLight = boardLight.color.clone();
  const coolLight = new THREE.Color(0.86, 0.95, 1.12);
  const fill = keep(new THREE.DirectionalLight(0xc9d4ff, 0.22));
  fill.position.set(600, 400, 800);
  scene.add(fill);

  // Layer 1 light rig for inspected items: matches desk lighting at rest (t = 0) and crossfades to even reading light (t = 1)
  const inspectAmbient = keep(new THREE.AmbientLight(0xffe2bd, 0.3));
  inspectAmbient.layers.set(1);
  scene.add(inspectAmbient);
  const inspectHemi = keep(new THREE.HemisphereLight(0xffe0b8, 0x2a1a10, 0.55));
  inspectHemi.layers.set(1);
  scene.add(inspectHemi);
  const inspectLamp = keep(new THREE.SpotLight(0xffcf8f, 6.5, 0, 0.95, 0.8, 0));
  inspectLamp.position.copy(LAMP_BULB);
  inspectLamp.target.position.set(20, 0, 40);
  inspectLamp.castShadow = false;
  inspectLamp.layers.set(1);
  inspectLamp.target.layers.set(1);
  scene.add(inspectLamp, inspectLamp.target);
  const inspectKey = keep(new THREE.DirectionalLight(0xc9d4ff, 0.22));
  inspectKey.position.set(600, 400, 800);
  inspectKey.layers.set(1);
  inspectKey.target.layers.set(1);
  scene.add(inspectKey, inspectKey.target);

  const inspAmbDesk = new THREE.Color(0xffe2bd);
  const inspAmbRead = new THREE.Color(0xfff5e6);
  const inspHemiSkyDesk = new THREE.Color(0xffe0b8);
  const inspHemiSkyRead = new THREE.Color(0xfff2dc);
  const inspHemiGndDesk = new THREE.Color(0x2a1a10);
  const inspHemiGndRead = new THREE.Color(0x9b866e);
  const inspKeyDesk = new THREE.Color(0xc9d4ff);
  const inspKeyRead = new THREE.Color(0xffeed6);
  const inspKeyDeskPos = new THREE.Vector3(600, 400, 800);

  // ----- the room -----
  const wall = add(new THREE.PlaneGeometry(3600, 2400), std({ map: tex(drawPlaster(1024, 768), 4), roughness: 1 }), scene, false);
  wall.position.set(0, 700, -500);
  // deep enough that looking down at the notes never runs off its front edge
  const deskTex = tex(drawWood(2048, 1408, 5, '#3b2416', [[1630, 780]]), 16);
  const deskTop = add(new THREE.BoxGeometry(1600, 36, 1100), std({ map: deskTex, roughness: 0.62, metalness: 0 }), scene, false);
  deskTop.position.set(0, -18, 50);
  scene.background = new THREE.Color(0x0d0805);

  // ----- the cork board -----
  const board = new THREE.Group();
  board.position.set(BOARD.x, BOARD.y, 0); // everything pinned is placed in world y, less this
  scene.add(board);
  const cork = add(new THREE.PlaneGeometry(BOARD.w, BOARD.h), std({ map: tex(drawCork(1472, 928), 8), roughness: 0.95 }), board, false);
  cork.position.z = BOARD.z;
  const frameMat = std({ map: tex(drawWood(512, 64, 33, '#4a2e1b'), 4), roughness: 0.55 });
  const fw = 30;
  for (const [x, y, w, h] of [
    [0, BOARD.h / 2 + fw / 2, BOARD.w + fw * 2, fw],
    [0, -BOARD.h / 2 - fw / 2, BOARD.w + fw * 2, fw],
    [-BOARD.w / 2 - fw / 2, 0, fw, BOARD.h],
    [BOARD.w / 2 + fw / 2, 0, fw, BOARD.h],
  ]) {
    const f = add(new THREE.BoxGeometry(w, h, 26), frameMat, board);
    f.position.set(x, y, -487);
  }
  const back = add(new THREE.BoxGeometry(BOARD.w, BOARD.h, 12), std({ color: 0x1c130c, roughness: 1 }), board, false);
  back.position.z = -494;

  const pinColours = [0xa8442f, 0xd8cbb0, 0xb08a4a, 0x7c2b24, 0xcfa65e];
  const pinHead = keep(new THREE.CylinderGeometry(4.2, 5.2, 7, 20));
  const pinCap = keep(new THREE.SphereGeometry(4.2, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2));
  const pinMats = pinColours.map((c) => std({ color: c, roughness: 0.32, metalness: 0.05 }));
  let pinN = 0;
  const pin = (parent: THREE.Object3D, x: number, y: number, z: number) => {
    const mat = pinMats[pinN++ % pinMats.length];
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.x = Math.PI / 2;
    const h = new THREE.Mesh(pinHead, mat);
    h.position.y = 3.5;
    const cap = new THREE.Mesh(pinCap, mat);
    cap.position.y = 7;
    g.add(h, cap);
    parent.add(g);
  };
  /** Something flat pinned to the board, with its shadow, at a slight angle. */
  let layer = 0;
  const pinned = (map: THREE.Texture, w: number, h: number, x: number, y: number, rot: number, pins: [number, number][] = [[0, h / 2 - 12]]) => {
    const g = new THREE.Group();
    const z = BOARD.z + 1.2 + layer++ * 0.5;
    g.position.set(x - BOARD.x, y - BOARD.y, z);
    g.rotation.z = rot;
    board.add(g);
    softShadow(w, h, g, -0.4);
    // its own picture lights it once it is taken down and held up to the eye
    const m = add(new THREE.PlaneGeometry(w, h), std({ map, roughness: 0.7, emissiveMap: map, emissive: 0x000000 }), g, false, false);
    m.position.z = 0.2;
    // the pins belong to the board: a print taken down leaves them behind
    const pinsAt = new THREE.Group();
    pinsAt.position.copy(g.position);
    pinsAt.rotation.copy(g.rotation);
    board.add(pinsAt);
    for (const [px, py] of pins) pin(pinsAt, px, py, 0.5);
    return { group: g, mesh: m };
  };

  type Print = { group: THREE.Group; mat: THREE.MeshStandardMaterial; base: THREE.Vector3; rot: number; w: number; h: number; lift: number; to: number };
  const prints = new Map<number, Print>();
  const nameItem = items.find((it) => it.frame === 0) ?? items[0];
  // the name print: the size of the roll's title frame as the reveal starts, so the cut can't be seen
  const nameW = NAME.w + 26;
  const nameH = (NAME.w * 2) / 3 + 26;
  {
    const c = drawPrint(pics.get(nameItem.frame)!, 3);
    const p = pinned(tex(c), nameW, nameH, NAME.x, NAME.y, 0, [
      [-nameW / 2 + 12, nameH / 2 - 12],
      [nameW / 2 - 12, nameH / 2 - 12],
    ]);
    pickables.set(p.mesh, { kind: 'print', frame: nameItem.frame });
    prints.set(nameItem.frame, { group: p.group, mat: p.mesh.material as THREE.MeshStandardMaterial, base: p.group.position.clone(), rot: 0, w: nameW, h: nameH, lift: 0, to: 0 });
  }
  const spots: [number, number, number][] = [
    [-300, 700, 0.04],
    [-318, 448, -0.035],
    [300, 704, -0.05],
    [322, 452, 0.035],
    [150, 368, 0.025],
    [-150, 372, -0.02],
  ];
  items
    .filter((it) => it !== nameItem)
    .forEach((it, i) => {
      const [x, y, rot] = spots[i % spots.length];
      const w = 190;
      const h = (174 * 2) / 3 + 16;
      const p = pinned(tex(drawPrint(pics.get(it.frame)!, 11 + i * 7)), w, h, x, y, rot);
      pickables.set(p.mesh, { kind: 'print', frame: it.frame });
      prints.set(it.frame, { group: p.group, mat: p.mesh.material as THREE.MeshStandardMaterial, base: p.group.position.clone(), rot, w, h, lift: 0, to: 0 });
    });
  // a length of negative across the top
  {
    const negs = items.filter((it) => it !== nameItem).slice(0, 4).map((it) => pics.get(it.frame)!);
    const t = tex(drawNegative(negs));
    const p = pinned(t, 360, 59, -20, 800, -0.018, [
      [-168, 0],
      [168, 0],
    ]);
    (p.mesh.material as THREE.MeshStandardMaterial).roughness = 0.35;
  }
  // an index card with the stack on it, in pen
  {
    const [c, g] = canvas(600, 380);
    paper(g, 600, 380, '#efe7d4', 5);
    g.strokeStyle = 'rgba(120,150,180,0.45)';
    g.lineWidth = 2;
    for (let y = 110; y < 380; y += 48) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(600, y);
      g.stroke();
    }
    g.strokeStyle = 'rgba(190,80,70,0.55)';
    g.beginPath();
    g.moveTo(0, 70);
    g.lineTo(600, 70);
    g.stroke();
    const r = rng(8);
    g.fillStyle = '#25304a';
    write(g, 'what I build with', 34, 56, 44, r, 600);
    ['Laravel · React · SvelteKit', 'Flutter · Rust · TypeScript', 'Vite · Docker · PostgreSQL'].forEach((l, i) => write(g, l, 34, 150 + i * 48, 40, r));
    const [x, y, rot] = spots[items.length - 1] ?? [-385, 300, 0.05];
    pinned(tex(c), 150, 95, x, y, rot);
  }

  const hitMat = keep(new THREE.MeshBasicMaterial({ visible: false }));
  // ----- the tape rack: a wooden cubby, two columns of four, each tape lying flat with its end out -----
  const oak = tex(drawWood(1024, 512, 61, '#5a3a22'), 8);
  const oakMat = std({ map: oak, roughness: 0.5 });
  const brass = std({ color: 0xb08a4a, metalness: 0.85, roughness: 0.32 });
  const CELL_W = TAPE.w + 9;
  const CELL_H = TAPE.h + 7;
  const BOARD_T = 10;
  const RACK_D = 116;
  const COLS = 2;
  const ROWS = 4;
  const rackW = COLS * CELL_W + (COLS + 1) * BOARD_T;
  const rackH = ROWS * CELL_H + (ROWS + 1) * BOARD_T;
  const RACK_FRONT = -185;
  const rack = new THREE.Group();
  rack.position.set(RACK_X, 0, RACK_FRONT - RACK_D / 2);
  scene.add(rack);
  for (let i = 0; i <= COLS; i++) {
    const b = add(new THREE.BoxGeometry(BOARD_T, rackH, RACK_D), oakMat, rack);
    b.position.set(-rackW / 2 + BOARD_T / 2 + i * (CELL_W + BOARD_T), rackH / 2, 0);
  }
  for (let j = 0; j <= ROWS; j++) {
    const b = add(new THREE.BoxGeometry(rackW, BOARD_T, RACK_D), oakMat, rack);
    b.position.set(0, BOARD_T / 2 + j * (CELL_H + BOARD_T), 0);
  }
  const rackBack = add(new THREE.BoxGeometry(rackW, rackH, 6), std({ color: 0x2a1a10, roughness: 0.9 }), rack);
  rackBack.position.set(0, rackH / 2, -RACK_D / 2 + 3);
  // small brass feet and a card on top, in pen, as the rest of the labels are
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const f = add(new THREE.CylinderGeometry(6, 7, 4, 16), brass, rack);
    f.position.set((sx * rackW) / 2 - sx * 18, -1, (sz * RACK_D) / 2 - sz * 18);
  }
  rack.position.y = 2;

  const tapePlastic = std({ color: 0x141210, roughness: 0.42, metalness: 0.05 });
  const tapeGeo = keep(new THREE.BoxGeometry(TAPE.w, TAPE.h, TAPE.d));
  type Tape = {
    group: THREE.Group;
    home: THREE.Vector3;
    out: number; // how far it is pulled out, mm, sprung
    vel: number;
    to: number;
    wobble: number;
  };
  const tapes = new Map<number, Tape>();
  const cellPos = (k: number) => {
    const col = Math.floor(k / ROWS);
    const row = ROWS - 1 - (k % ROWS); // fill from the top down
    return new THREE.Vector3(
      RACK_X - rackW / 2 + BOARD_T + CELL_W / 2 + col * (CELL_W + BOARD_T),
      2 + BOARD_T + row * (CELL_H + BOARD_T) + TAPE.h / 2 + 0.6,
      RACK_FRONT - TAPE.d / 2 + 5,
    );
  };
  const makeTape = (title: string | null, channel: number, seed: number) => {
    const g = new THREE.Group();
    const spine = std({ map: tex(drawSpine(title, channel, seed), 8), roughness: 0.6 });
    const face = std({ map: tex(drawTapeFace(title, seed), 4), roughness: 0.5 });
    // box faces: +x, -x, +y (face), -y, +z (the end with the label), -z
    const m = new THREE.Mesh(tapeGeo, [tapePlastic, tapePlastic, face, tapePlastic, spine, tapePlastic]);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    scene.add(g);
    return { g, m };
  };
  items.forEach((it, k) => {
    const { g, m } = makeTape(it.title, k + 1, k * 17 + 3);
    const home = cellPos(k);
    home.z += (rng(k * 5 + 1)() - 0.5) * 6; // not all pushed in the same
    g.position.copy(home);
    // the slot, not the tape, is what the pointer finds: the tape moves when touched, the slot stays put
    const slot = add(new THREE.BoxGeometry(CELL_W, CELL_H, RACK_D + 4), hitMat, scene, false, false);
    slot.position.set(home.x, home.y, RACK_FRONT - RACK_D / 2 + 2);
    pickables.set(slot, { kind: 'tape', frame: it.frame });
    pickables.set(m, { kind: 'tape', frame: it.frame }); // and the part that has come out
    tapes.set(it.frame, { group: g, home, out: 0, vel: 0, to: 0, wobble: 0 });
  });
  // one more, unlabelled, and an empty slot
  if (items.length < COLS * ROWS) {
    const { g } = makeTape(null, 0, 99);
    g.position.copy(cellPos(items.length)).add(new THREE.Vector3(0, 0, -6));
  }

  // ----- the television, with a tape slot under the picture -----
  const tv = new THREE.Group();
  tv.position.copy(TV);
  tv.rotation.y = TV_YAW;
  scene.add(tv);
  const shellMat = std({ color: 0x2c2723, roughness: 0.48, metalness: 0.05 });
  const veneer = std({ map: tex(drawWood(512, 512, 77, '#4a2c18'), 4), roughness: 0.45 });
  const TVW = 340;
  const TVH = 280;
  const TVD = 300;
  const body = add(new THREE.BoxGeometry(TVW, TVH, TVD), [veneer, veneer, veneer, shellMat, shellMat, shellMat], tv);
  body.position.set(0, TVH / 2 + 6, -TVD / 2);
  const face = add(new THREE.BoxGeometry(TVW - 8, TVH - 8, 6), shellMat, tv);
  face.position.set(0, TVH / 2 + 6, 3);
  for (const sx of [-1, 1]) {
    const foot = add(new THREE.BoxGeometry(40, 6, 40), shellMat, tv);
    foot.position.set((sx * TVW) / 2 - sx * 40, 3, -TVD / 2);
  }
  // the picture tube: a bulging 4:3 face in a deep bezel
  const SCR = { w: 228, h: 171, x: -40, y: TVH / 2 + 40 };
  const bezel = add(new THREE.BoxGeometry(SCR.w + 26, SCR.h + 26, 8), std({ color: 0x1a1714, roughness: 0.6 }), tv);
  bezel.position.set(SCR.x, SCR.y, 7);
  const scrGeo = new THREE.PlaneGeometry(SCR.w, SCR.h, 24, 18);
  {
    const p = scrGeo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / (SCR.w / 2);
      const v = p.getY(i) / (SCR.h / 2);
      p.setZ(i, 7 * (1 - u * u * 0.6) * (1 - v * v * 0.6));
    }
    scrGeo.computeVertexNormals();
  }
  const tvSlides = items.map((it) => tex(drawTv(pics.get(it.frame)!), 4));
  const tvIdle = tex(drawTv(null), 4);
  const screenMat = keep(new THREE.MeshBasicMaterial({ map: tvSlides[0] ?? tvIdle, color: new THREE.Color(0.3, 0.28, 0.26) }));
  const screen = add(scrGeo, screenMat, tv, false, false);
  screen.position.set(SCR.x, SCR.y, 10);
  // a soft reflection of the room on the glass
  {
    const [c, g] = canvas(256, 192);
    const gr = g.createLinearGradient(0, 0, 256, 192);
    gr.addColorStop(0, 'rgba(255,240,220,0.16)');
    gr.addColorStop(0.35, 'rgba(255,240,220,0.02)');
    gr.addColorStop(1, 'rgba(255,240,220,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 192);
    const glass = add(scrGeo.clone(), keep(new THREE.MeshBasicMaterial({ map: tex(c, 1), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })), tv, false, false);
    glass.position.set(SCR.x, SCR.y, 10.6);
  }
  // the side panel: speaker grille, channel dial and volume
  const grille = add(new THREE.PlaneGeometry(64, 120), std({ map: tex(drawGrille(), 2), roughness: 0.8 }), tv, false);
  grille.position.set(SCR.x + SCR.w / 2 + 62, SCR.y + 22, 6.2);
  for (const [dy, r0] of [
    [-62, 15],
    [-100, 11],
  ] as const) {
    const dial = add(new THREE.CylinderGeometry(r0, r0 + 1, 12, 28), std({ color: 0xb9ad98, roughness: 0.4, metalness: 0.2 }), tv);
    dial.rotation.x = Math.PI / 2;
    dial.position.set(SCR.x + SCR.w / 2 + 62, SCR.y + dy, 12);
    const tick = add(new THREE.BoxGeometry(2.5, r0 * 0.9, 1.5), std({ color: 0x2a221b }), tv, false);
    tick.position.set(SCR.x + SCR.w / 2 + 62, SCR.y + dy + r0 * 0.45, 18.5);
  }
  // the tape deck along the bottom: slot with its flap, the display, buttons and a light
  const SLOT = { w: 196, h: 30, x: -40, y: 44 };
  const slotHole = add(new THREE.BoxGeometry(SLOT.w + 10, SLOT.h + 10, 4), std({ color: 0x070605, roughness: 1 }), tv, false);
  slotHole.position.set(SLOT.x, SLOT.y, 5.2);
  const flapPivot = new THREE.Group();
  flapPivot.position.set(SLOT.x, SLOT.y + SLOT.h / 2, 7.6);
  tv.add(flapPivot);
  const flap = add(new THREE.BoxGeometry(SLOT.w, SLOT.h, 2), shellMat, flapPivot);
  flap.position.y = -SLOT.h / 2;
  const displays = new Map<string, THREE.Texture>();
  const displayTex = (t: string) => {
    if (!displays.has(t)) displays.set(t, tex(drawDisplay(t), 2));
    return displays.get(t)!;
  };
  items.forEach((_, k) => displayTex(`CH ${String(k + 1).padStart(2, '0')}`));
  const displayMat = keep(new THREE.MeshBasicMaterial({ map: displayTex('- -') }));
  const display = add(new THREE.PlaneGeometry(56, 18), displayMat, tv, false, false);
  display.position.set(SCR.x + SCR.w / 2 + 62, SLOT.y + 4, 6.4);
  for (let k = 0; k < 4; k++) {
    const b = add(new THREE.BoxGeometry(22, 9, 5), std({ color: 0x3a332c, roughness: 0.5 }), tv);
    b.position.set(SLOT.x - SLOT.w / 2 + 14 + k * 28, SLOT.y - 32, 7);
  }
  const led = add(new THREE.SphereGeometry(2.6, 12, 8), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.25, 0.1) })), tv, false, false);
  led.position.set(SCR.x + SCR.w / 2 + 40, SLOT.y - 32, 7);
  // rabbit-ear aerial
  for (const s of [-1, 1]) {
    const a = new THREE.Vector3(30, TVH + 6, -TVD / 2);
    const b = a.clone().add(new THREE.Vector3(s * 120, 230, -40));
    const rod = between(tv.localToWorld(a.clone()), tv.localToWorld(b.clone()), 1.6, brass);
    void rod;
  }
  const aerialBase = add(new THREE.SphereGeometry(16, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), shellMat, tv);
  aerialBase.position.set(30, TVH + 6, -TVD / 2);
  const glow = keep(new THREE.PointLight(0xdfe6ff, 0, 420, 0));
  glow.position.set(SCR.x, SCR.y, 120);
  tv.add(glow);
  let shown = -1;
  let screenB = 0.3;
  let flickT = 0;
  tv.updateMatrixWorld(true);
  const slotWorld = tv.localToWorld(new THREE.Vector3(SLOT.x, SLOT.y, 0));
  const tvNormal = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), TV_YAW);
  const screenWorld = tv.localToWorld(new THREE.Vector3(SCR.x, SCR.y, 14));
  const tvQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), TV_YAW);
  // the tape that is going in, or coming out, and how far along it is (seconds)
  let play: { frame: number; t: number; dir: 1 | -1; kind: 'tape' | 'print' } | null = null;
  let clicked = false;
  let justClicked = false;
  const printFrom = new THREE.Quaternion();
  // the inspected thing can be turned over by dragging
  let spinYaw = 0;
  let spinPitch = 0;
  let spinHeld = 0; // seconds a drag still counts as holding it

  // ----- the desk lamp -----
  {
    const enamel = std({ color: 0x3e4a3c, roughness: 0.35, metalness: 0.25 });
    const steel = std({ color: 0x9a948a, roughness: 0.3, metalness: 0.9 });
    const lb = new THREE.Vector3(-600, 0, -280);
    const baseM = add(new THREE.CylinderGeometry(78, 86, 20, 48), enamel);
    baseM.position.set(lb.x, 10, lb.z);
    const j0 = new THREE.Vector3(lb.x, 30, lb.z);
    const j1 = new THREE.Vector3(-610, 500, -260);
    const j2 = LAMP_BULB.clone().add(new THREE.Vector3(-58, 60, -40));
    for (const s of [-7, 7]) {
      between(j0.clone().add(new THREE.Vector3(s, 0, 0)), j1.clone().add(new THREE.Vector3(s, 0, 0)), 3.4, steel);
      between(j1.clone().add(new THREE.Vector3(s, 0, 0)), j2.clone().add(new THREE.Vector3(s, 0, 0)), 3.4, steel);
    }
    // the springs
    for (const [a, b] of [
      [j0, j1],
      [j1, j2],
    ]) {
      const p = a.clone().lerp(b, 0.25).add(new THREE.Vector3(0, 14, 10));
      const q = a.clone().lerp(b, 0.62).add(new THREE.Vector3(0, 14, 10));
      between(p, q, 2.2, steel);
    }
    for (const j of [j0, j1, j2]) {
      const k = add(new THREE.CylinderGeometry(9, 9, 24, 20), steel);
      k.rotation.z = Math.PI / 2;
      k.position.copy(j);
    }
    // the shade, pointed at the desk
    const dir = lamp.target.position.clone().sub(LAMP_BULB).normalize();
    const shade = new THREE.Group();
    shade.position.copy(LAMP_BULB);
    shade.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    scene.add(shade);
    const cone = add(new THREE.CylinderGeometry(26, 82, 120, 48, 1, true), std({ color: 0x3e4a3c, roughness: 0.35, metalness: 0.25, side: THREE.DoubleSide }), shade);
    cone.position.y = 20;
    const inside = add(new THREE.CylinderGeometry(25, 81, 119, 48, 1, true), std({ color: 0xf2e6cc, roughness: 0.6, side: THREE.BackSide, emissive: 0x6b4a22, emissiveIntensity: 0.6 }), shade, false, false);
    inside.position.y = 20;
    const cap = add(new THREE.CylinderGeometry(30, 26, 18, 32), std({ color: 0x3e4a3c, roughness: 0.35, metalness: 0.25 }), shade);
    cap.position.y = 88;
    const bulb = add(new THREE.SphereGeometry(22, 24, 16), keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 1.05) })), shade, false, false);
    bulb.position.y = 52;
    between(j2, LAMP_BULB.clone().addScaledVector(dir, -88), 4, steel);
  }

  // ----- the notes in front -----
  const notesG = new THREE.Group();
  scene.add(notesG);
  // the notebook, open, its pages curling up toward the spine
  const nb = new THREE.Group();
  const nbBasePos = new THREE.Vector3(-110, 0, 250);
  const nbBaseRotY = 0.07;
  nb.position.copy(nbBasePos);
  nb.rotation.y = nbBaseRotY;
  notesG.add(nb);
  let nbPageL!: THREE.Mesh;
  let nbPageR!: THREE.Mesh;
  let nbLinkHit!: THREE.Mesh;
  const nbCoverM = add(new THREE.BoxGeometry(436, 4, 300), std({ color: 0x5a3523, roughness: 0.7 }), nb);
  nbCoverM.position.y = 2;
  const nbBlock = add(new THREE.BoxGeometry(420, 7, 288), std({ color: 0xe6dcc6, roughness: 0.9 }), nb);
  nbBlock.position.y = 7.5;
  {
    let nbLinkCenter = { x: 0, y: 0 };
    const pageTex = (side: 'l' | 'r') => {
      const [c, g] = canvas(1000, 1380);
      paper(g, 1000, 1380, '#efe6d2', side === 'l' ? 41 : 42);
      g.strokeStyle = 'rgba(110,140,175,0.42)';
      g.lineWidth = 2.2;
      for (let y = 170; y < 1340; y += 64) {
        g.beginPath();
        g.moveTo(side === 'l' ? 40 : 0, y);
        g.lineTo(side === 'l' ? 1000 : 960, y);
        g.stroke();
      }
      g.strokeStyle = 'rgba(200,90,80,0.5)';
      g.beginPath();
      const mx = side === 'l' ? 140 : 100;
      g.moveTo(mx, 0);
      g.lineTo(mx, 1380);
      g.stroke();
      // the gutter darkens toward the spine
      const gut = g.createLinearGradient(side === 'l' ? 1000 : 0, 0, side === 'l' ? 880 : 120, 0);
      gut.addColorStop(0, 'rgba(70,45,20,0.28)');
      gut.addColorStop(1, 'rgba(70,45,20,0)');
      g.fillStyle = gut;
      g.fillRect(0, 0, 1000, 1380);
      const r = rng(side === 'l' ? 3 : 4);
      g.fillStyle = '#26324c';
      g.strokeStyle = '#26324c';
      const x0 = mx + 30;
      if (side === 'l') {
        const end = write(g, 'on the roll', x0, 150, 78, r, 600);
        handLine(g, [
          [x0, 166],
          [end - 20, 162],
        ], r, 3);
        notes.projects.forEach(([t, what], i) => {
          const y = 150 + 64 * 2 + i * 64 * 3;
          write(g, t, x0, y, 62, r, 600);
          write(g, '— ' + what, x0 + 36, y + 64, 50, r);
          if (i === 0) {
            // ticked off
            handLine(g, [
              [x0 - 70, y - 22],
              [x0 - 56, y - 6],
              [x0 - 30, y - 44],
            ], r, 3.4);
          }
        });
      } else {
        const end = write(g, 'about', x0, 150, 78, r, 600);
        handLine(g, [
          [x0, 166],
          [end - 20, 164],
        ], r, 3);
        let y = 150 + 64 * 2;
        for (const line of notes.about) {
          // wrap into the ruled lines
          g.font = `400 54px ${HAND}`;
          let cur = '';
          for (const word of line.split(' ')) {
            if (g.measureText(cur + word).width > 760 && cur) {
              write(g, cur.trim(), x0, y, 54, r);
              y += 64;
              cur = '';
            }
            cur += word + ' ';
          }
          write(g, cur.trim(), x0, y, 54, r);
          y += 64 * 2;
        }
        y += 64;
        const e = write(g, 'say hello →', x0, y, 58, r, 600);
        write(g, notes.contactLabel, e + 10, y, 58, r);
        // circled
        nbLinkCenter = { x: x0 + 330, y: y - 18 };
        g.lineWidth = 2.6;
        g.beginPath();
        g.ellipse(nbLinkCenter.x, nbLinkCenter.y, 370, 50, -0.02, 0.2, Math.PI * 2 + 0.5);
        g.stroke();
      }
      return tex(c, 16);
    };
    for (const side of ['l', 'r'] as const) {
      const geoP = new THREE.PlaneGeometry(206, 284, 48, 1);
      const pos = geoP.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const d = side === 'l' ? 103 - x : x + 103; // distance from the spine
        pos.setZ(i, 9 * Math.exp(-d / 22) + 1.2 * Math.sin((d / 206) * Math.PI));
      }
      geoP.computeVertexNormals();
      const page = add(geoP, std({ map: pageTex(side), roughness: 0.92 }), nb, false, true);
      page.rotation.x = -Math.PI / 2;
      page.position.set(side === 'l' ? -104 : 104, 11.2, 0);
      if (side === 'l') nbPageL = page;
      else nbPageR = page;
    }
    const localX = (nbLinkCenter.x / 1000 - 0.5) * 206;
    const localY = (0.5 - nbLinkCenter.y / 1380) * 284;
    const dSpine = localX + 103;
    const localZ = 9 * Math.exp(-dSpine / 22) + 1.2 * Math.sin((dSpine / 206) * Math.PI) + 2.0;
    nbLinkHit = new THREE.Mesh(keep(new THREE.PlaneGeometry((740 / 1000) * 206, (100 / 1380) * 284)), hitMat);
    nbLinkHit.position.set(localX, localY, localZ);
    nbPageR.add(nbLinkHit);

    pickables.set(nbCoverM, { kind: 'inspect', item: 'notebook' });
    pickables.set(nbBlock, { kind: 'inspect', item: 'notebook' });
    pickables.set(nbPageL, { kind: 'inspect', item: 'notebook' });
    pickables.set(nbPageR, { kind: 'inspect', item: 'notebook' });

    // a paper clip on the corner of the right page
    const clip = add(new THREE.TorusGeometry(7, 0.9, 8, 40, Math.PI * 1.7), std({ color: 0xaaa49a, metalness: 0.9, roughness: 0.3 }), nb);
    clip.rotation.x = -Math.PI / 2;
    clip.scale.set(1, 3, 1);
    clip.position.set(190, 13, -128);
  }
  // a sheet of squared paper with a pencil sketch of this site, and a sticky note with the address
  const sh = new THREE.Group();
  const shBasePos = new THREE.Vector3(255, 0, 275);
  const shBaseRotY = -0.16;
  sh.position.copy(shBasePos);
  sh.rotation.y = shBaseRotY;
  notesG.add(sh);
  let shSheet!: THREE.Mesh;
  let shNote!: THREE.Mesh;
  const noteShadowMat = keep(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0, depthWrite: false }));
  {
    const [c, g] = canvas(1000, 1400);
    paper(g, 1000, 1400, '#ece4d0', 77);
    g.strokeStyle = 'rgba(100,150,140,0.25)';
    g.lineWidth = 1.4;
    for (let x = 0; x < 1000; x += 40) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 1400);
      g.stroke();
    }
    for (let y = 0; y < 1400; y += 40) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(1000, y);
      g.stroke();
    }
    const r = rng(12);
    g.strokeStyle = 'rgba(70,64,60,0.85)';
    g.fillStyle = 'rgba(70,64,60,0.9)';
    // the cassette
    handLine(g, [[150, 260], [150, 520]], r, 3, 2);
    handLine(g, [[290, 260], [290, 520]], r, 3, 2);
    g.lineWidth = 3;
    g.beginPath();
    g.ellipse(220, 260, 70, 20, 0, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.ellipse(220, 520, 70, 20, 0, 0, Math.PI);
    g.stroke();
    handLine(g, [[200, 240], [200, 200], [240, 200], [240, 240]], r, 3);
    // the film running out of it into a strip of frames
    handLine(g, [[290, 330], [420, 330], [560, 360], [860, 360]], r, 3, 2);
    handLine(g, [[290, 450], [420, 450], [560, 480], [860, 480]], r, 3, 2);
    for (let x = 580; x < 860; x += 70) {
      g.strokeRect(x, 380, 52, 80);
      for (let k = 0; k < 3; k++) g.fillRect(x + 6 + k * 16, 366, 8, 8), g.fillRect(x + 6 + k * 16, 466, 8, 8);
    }
    g.fillStyle = 'rgba(60,56,52,0.95)';
    write(g, 'hold', 110, 640, 60, r);
    write(g, '→ load', 260, 640, 60, r);
    write(g, '→ roll', 450, 640, 60, r);
    write(g, '→ desk', 640, 640, 60, r);
    handLine(g, [[630, 660], [820, 655]], r, 2.4);
    // the desk, from above, small
    g.strokeStyle = 'rgba(70,64,60,0.75)';
    handLine(g, [[160, 820], [840, 820], [840, 1220], [160, 1220], [160, 820]], r, 2.6);
    handLine(g, [[200, 860], [800, 860], [800, 940], [200, 940], [200, 860]], r, 2);
    write(g, 'board', 430, 915, 46, r);
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      g.arc(400 + (k % 3) * 70, 1030 + Math.floor(k / 3) * 70, 22, 0, Math.PI * 2);
      g.stroke();
    }
    write(g, 'tapes', 640, 1080, 46, r);
    handLine(g, [[220, 1150], [360, 1150], [360, 1200], [220, 1200], [220, 1150]], r, 2);
    write(g, 'notes', 230, 1260, 46, r);
    shSheet = add(new THREE.PlaneGeometry(210, 294), std({ map: tex(c, 16), roughness: 0.92 }), sh, false, true);
    shSheet.rotation.x = -Math.PI / 2;
    shSheet.position.y = 0.6;
    // its back: plain paper, a little grubby, with the squares showing faintly through
    {
      const [bc, bg] = canvas(500, 700);
      paper(bg, 500, 700, '#e6ddc8', 78);
      bg.strokeStyle = 'rgba(100,150,140,0.1)';
      for (let x = 0; x < 500; x += 20) {
        bg.beginPath();
        bg.moveTo(x, 0);
        bg.lineTo(x, 700);
        bg.stroke();
      }
      const shBack = add(new THREE.PlaneGeometry(210, 294), std({ map: tex(bc, 4), roughness: 0.92 }), sh, false, false);
      shBack.rotation.x = Math.PI / 2;
      shBack.position.y = 0.4;
    }
    pickables.set(shSheet, { kind: 'inspect', item: 'sheet' });
    // soft shadow under the sticky note for reading mode (where directional shadows aren't cast)
    const noteShadow = add(new THREE.PlaneGeometry(88, 88), noteShadowMat, sh, false, false);
    noteShadow.rotation.x = -Math.PI / 2;
    noteShadow.rotation.z = 0.12;
    noteShadow.position.set(44, 1.0, -64);
    // the sticky note
    const [nc, ng] = canvas(600, 600);
    paper(ng, 600, 600, '#e8cf7e', 3);
    const sg = ng.createLinearGradient(0, 0, 0, 90);
    sg.addColorStop(0, 'rgba(120,90,20,0.22)');
    sg.addColorStop(1, 'rgba(120,90,20,0)');
    ng.fillStyle = sg;
    ng.fillRect(0, 0, 600, 90);
    const nr = rng(31);
    ng.fillStyle = '#26324c';
    write(ng, 'say hello', 70, 220, 96, nr, 600);
    write(ng, notes.contactLabel, 60, 380, 70, nr);
    ng.strokeStyle = '#26324c';
    handLine(ng, [[70, 420], [520, 414]], nr, 3);
    write(ng, '↗', 470, 520, 90, nr);
    const ngeo = new THREE.PlaneGeometry(80, 80, 8, 8);
    const np = ngeo.attributes.position;
    for (let i = 0; i < np.count; i++) {
      const y = np.getY(i);
      const x = np.getX(i);
      np.setZ(i, Math.max(0, -y - 10) ** 2 * 0.012 + Math.max(0, x - 20) * Math.max(0, -y - 20) * 0.004); // the bottom edge lifts
    }
    ngeo.computeVertexNormals();
    shNote = add(ngeo, std({ map: tex(nc, 8), roughness: 0.85, side: THREE.DoubleSide }), sh, true, true);
    shNote.rotation.x = -Math.PI / 2;
    shNote.rotation.z = 0.12;
    shNote.position.set(40, 1.6, -70);
    pickables.set(shNote, { kind: 'note', href: notes.contactHref });
  }
  // a pencil, an eraser and a mug of coffee
  const pencil = new THREE.Group();
  const pencilBaseY = 17.5;
  {
    pencil.position.set(-20, pencilBaseY, 300);
    pencil.rotation.y = 0.5;
    notesG.add(pencil);
    const lacquer = std({ color: 0x2f4a3a, roughness: 0.35 });
    const body = add(new THREE.CylinderGeometry(3.8, 3.8, 150, 6), lacquer, pencil);
    body.rotation.z = Math.PI / 2;
    const wood = add(new THREE.ConeGeometry(3.8, 18, 6), std({ color: 0xd9b48a, roughness: 0.8 }), pencil);
    wood.rotation.z = Math.PI / 2;
    wood.position.x = 84;
    const lead = add(new THREE.ConeGeometry(1.2, 5, 12), std({ color: 0x2a2826, roughness: 0.4, metalness: 0.5 }), pencil);
    lead.rotation.z = -Math.PI / 2;
    lead.position.x = 95.5;
    const ferrule = add(new THREE.CylinderGeometry(4.1, 4.1, 12, 16), brass, pencil);
    ferrule.rotation.z = Math.PI / 2;
    ferrule.position.x = -81;
    const rubber = add(new THREE.CylinderGeometry(3.9, 3.9, 8, 16), std({ color: 0xc98f7d, roughness: 0.9 }), pencil);
    rubber.rotation.z = Math.PI / 2;
    rubber.position.x = -91;
    const eraser = add(new THREE.BoxGeometry(46, 11, 20), std({ color: 0xd9c9b0, roughness: 0.9 }), notesG);
    eraser.position.set(-420, 5.5, 330);
    eraser.rotation.y = -0.4;
    const mug = new THREE.Group();
    mug.position.set(560, 0, 110);
    notesG.add(mug);
    const ceramic = std({ color: 0xd8cfbf, roughness: 0.18, metalness: 0 });
    const outer = add(new THREE.CylinderGeometry(42, 40, 96, 48, 1, true), ceramic, mug);
    outer.position.y = 48;
    const inner = add(new THREE.CylinderGeometry(38, 37, 92, 48, 1, true), std({ color: 0xcfc4b2, roughness: 0.2, side: THREE.BackSide }), mug, false);
    inner.position.y = 50;
    const lipM = add(new THREE.TorusGeometry(40, 2.2, 10, 48), ceramic, mug);
    lipM.rotation.x = Math.PI / 2;
    lipM.position.y = 96;
    const bottom = add(new THREE.CylinderGeometry(40, 40, 6, 48), ceramic, mug);
    bottom.position.y = 3;
    const coffee = add(new THREE.CircleGeometry(38, 48), std({ color: 0x2a140a, roughness: 0.08 }), mug, false);
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 80;
    const handle = add(new THREE.TorusGeometry(22, 6, 14, 32, Math.PI * 1.2), ceramic, mug);
    handle.rotation.z = -Math.PI * 0.6;
    handle.position.set(44, 50, 0);
    mug.rotation.y = 2.3;
  }

  // ----- the camera -----
  let aspect = 1;
  const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  type Pose = { pos: THREE.Vector3; look: THREE.Vector3 };
  const fit = (look: THREE.Vector3, dir: THREE.Vector3, w: number, h: number): Pose => {
    const d = Math.max(w / 2 / (tanV * aspect), h / 2 / tanV);
    return { pos: look.clone().addScaledVector(dir.clone().normalize(), d), look: look.clone() };
  };
  const views: Record<DeskView, () => Pose> = {
    board: () =>
      aspect < 0.9
        ? fit(new THREE.Vector3(0, 560, -490), new THREE.Vector3(0, -0.1, 1), 560, 520)
        : fit(new THREE.Vector3(0, 575, -490), new THREE.Vector3(0, -0.14, 1), BOARD.w + 140, BOARD.h + 90),
    desk: () =>
      aspect < 0.9
        ? fit(new THREE.Vector3(175, 110, -185), new THREE.Vector3(0, 0.5, 1), 1060, 620)
        : fit(new THREE.Vector3(170, 120, -175), new THREE.Vector3(0, 0.55, 1), 1000, 540),
    notes: () => (aspect < 0.9 ? fit(new THREE.Vector3(-20, 0, 240), new THREE.Vector3(0, 1.8, 0.7), 470, 520) : fit(new THREE.Vector3(60, 0, 255), new THREE.Vector3(0, 1.8, 0.75), 900, 470)),
  };
  const cur: Pose = views.desk();
  let view: DeskView = 'desk';
  let reveal: { t: number; dur: number; start: Pose } | null = null;
  const smoothP = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  let hovered: DeskHit = null;
  const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const sm = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const lerpPose = (a: Pose, b: Pose, t: number): Pose => ({ pos: a.pos.clone().lerp(b.pos, t), look: a.look.clone().lerp(b.look, t) });

  const setGroupLayer = (obj: THREE.Object3D, layer: number) => {
    obj.traverse((o) => o.layers.set(layer));
  };
  const inspectables: Record<
    InspectItem,
    {
      group: THREE.Group;
      basePos: THREE.Vector3;
      baseQuat: THREE.Quaternion;
      width: number;
      height: number;
      centerY: number;
      hover: number;
      hoverTo: number;
      inspectMeshes: THREE.Object3D[];
    }
  > = {
    notebook: {
      group: nb,
      basePos: nbBasePos,
      baseQuat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, nbBaseRotY, 0)),
      width: 436,
      height: 300,
      centerY: 10,
      hover: 0,
      hoverTo: 0,
      inspectMeshes: [nbLinkHit, nbPageL, nbPageR, nbCoverM, nbBlock],
    },
    sheet: {
      group: sh,
      basePos: shBasePos,
      baseQuat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, shBaseRotY, 0)),
      width: 210,
      height: 294,
      centerY: 2,
      hover: 0,
      hoverTo: 0,
      inspectMeshes: [shNote, shSheet],
    },
  };
  let inspectTarget: InspectItem | null = null;
  let inspectActive: InspectItem | null = null;
  let inspectRaw = 0;
  let inspectEased = 0;
  const rx90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const camForward = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const tiltEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const tiltQ = new THREE.Quaternion();
  const targetQuat = new THREE.Quaternion();
  const localCenter = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const keyReadPos = new THREE.Vector3();

  const desk: Desk = {
    scene,
    camera,
    textures,
    get view() {
      return view;
    },
    get inspecting() {
      return inspectTarget;
    },
    get inspectT() {
      return inspectEased;
    },
    get revealing() {
      return reveal !== null;
    },
    get revealT() {
      return reveal ? reveal.t / reveal.dur : 1;
    },
    resize(w, h) {
      aspect = w / h;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    },
    setView(v) {
      view = v;
    },
    inspect(item) {
      if (item !== null) {
        if (inspectActive && inspectActive !== item) {
          const prev = inspectables[inspectActive];
          prev.group.position.copy(prev.basePos);
          prev.group.quaternion.copy(prev.baseQuat);
          prev.group.scale.setScalar(1);
          setGroupLayer(prev.group, 0);
          pencil.position.y = pencilBaseY;
          noteShadowMat.opacity = 0;
          inspectRaw = 0;
          inspectEased = 0;
        }
        inspectTarget = item;
        inspectActive = item;
        spinYaw = 0;
        spinPitch = 0;
        setGroupLayer(inspectables[item].group, 1);
        desk.hover(null);
      } else {
        inspectTarget = null;
      }
    },
    reveal(fill, duration) {
      const z = BOARD.z + 1.2;
      const d = ((NAME.w * 2) / 3) * fill / (2 * tanV);
      const look = new THREE.Vector3(NAME.x, NAME.y, z);
      reveal = { t: 0, dur: duration, start: { pos: look.clone().add(new THREE.Vector3(0, 0, d)), look } };
      view = 'desk';
    },
    pick(ndc) {
      if (!ndc || reveal) return null;
      if (inspectTarget !== null) {
        ray.layers.set(1);
        ray.setFromCamera(ndc, camera);
        const hits = ray.intersectObjects(inspectables[inspectTarget].inspectMeshes, false);
        if (hits.length > 0) {
          const hitObj = hits[0].object;
          if (hitObj === nbLinkHit || hitObj === shNote) return { kind: 'note', href: notes.contactHref };
          return { kind: 'inspect', item: inspectTarget };
        }
        return null;
      }
      ray.layers.set(0);
      ray.layers.enable(1);
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObjects([...pickables.keys()], false);
      for (const h of hits) {
        const found = pickables.get(h.object);
        if (found) return found;
      }
      return null;
    },
    hover(hit) {
      hovered = hit;
      if (inspectTarget !== null || play) {
        for (const t of tapes.values()) t.to = 0;
        for (const p of prints.values()) p.to = 0;
        inspectables.notebook.hoverTo = 0;
        inspectables.sheet.hoverTo = 0;
        if (shown !== -1) {
          shown = -1;
          flickT = 1;
        }
        return;
      }
      const isFrameHit = hit && (hit.kind === 'tape' || hit.kind === 'print');
      for (const [f, t] of tapes) {
        const to = isFrameHit && hit.frame === f ? 1 : 0;
        if (to > t.to) {
          t.vel -= 90; // touched: it gives a little before it slides out
          t.wobble = 1;
        }
        t.to = to;
      }
      for (const [f, p] of prints) p.to = hit && hit.kind === 'print' && hit.frame === f ? 1 : 0;
      inspectables.notebook.hoverTo = hit?.kind === 'inspect' && hit.item === 'notebook' ? 1 : 0;
      inspectables.sheet.hoverTo = hit?.kind === 'inspect' && hit.item === 'sheet' ? 1 : 0;
      const frame = isFrameHit ? hit.frame : -1;
      if (frame !== shown) {
        shown = frame;
        const k = items.findIndex((it) => it.frame === frame);
        if (k >= 0) screenMat.map = tvSlides[k];
        displayMat.map = displayTex(k >= 0 ? `CH ${String(k + 1).padStart(2, '0')}` : '- -');
        flickT = k >= 0 ? 0 : 1;
      }
    },
    lift(frame, open, kind = 'tape') {
      if (open) {
        if (play || !(kind === 'tape' ? tapes.has(frame) : prints.has(frame))) return;
        play = { frame, t: 0, dir: 1, kind };
        for (const p of prints.values()) p.to = 0;
        clicked = false;
        for (const t of tapes.values()) t.to = 0;
      } else if (play && play.frame === frame) {
        play.dir = -1;
        if (play.kind === 'print') prints.get(frame)!.group.visible = true;
        if (play.kind === 'tape') {
          shown = -1;
          screenMat.map = tvIdle;
          displayMat.map = displayTex('- -');
        }
        clicked = false;
      }
    },
    get busy() {
      return play !== null;
    },
    handOver() {
      if (play && play.kind === 'print') prints.get(play.frame)!.group.visible = false;
    },
    pictureRect() {
      if (!play) return null;
      let obj: THREE.Object3D;
      let cx = 0;
      let cy = 0;
      let hw = 0;
      let hh = 0;
      let z = 0;
      if (play.kind === 'tape') {
        obj = tv;
        [cx, cy, hw, hh, z] = [SCR.x, SCR.y, SCR.w / 2, SCR.h / 2, 12];
      } else {
        const pr = prints.get(play.frame)!;
        obj = pr.group;
        [hw, hh, z] = [(pr.w * PRINT_PIC.w) / 2, (pr.h * PRINT_PIC.h) / 2, 0.3];
      }
      obj.updateMatrixWorld();
      let x0 = 1;
      let y0 = 1;
      let x1 = 0;
      let y1 = 0;
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const v = obj.localToWorld(new THREE.Vector3(cx + sx * hw, cy + sy * hh, z)).project(camera);
        const x = (v.x + 1) / 2;
        const y = (1 - v.y) / 2;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    },
    takeClick() {
      const c = justClicked;
      justClicked = false;
      return c;
    },
    get played() {
      return play !== null && play.dir > 0 && play.t >= (play.kind === 'tape' ? PLAY_TIME : PRINT_TIME) - 0.02;
    },
    spin(dx, dy) {
      spinHeld = 0.12;
      spinYaw += dx;
      spinPitch = Math.max(-1.4, Math.min(1.4, spinPitch + dy));
    },
    update(dt, pointer, now) {
      const k = 1 - Math.exp(-dt * 3);
      smoothP.lerp(pointer, 1 - Math.exp(-dt * 3.5));
      let moved = false;
      // let go of, a picked-up thing settles back to face you
      spinHeld -= dt;
      if (spinHeld <= 0 && (Math.abs(spinYaw) > 1e-4 || Math.abs(spinPitch) > 1e-4)) {
        const back = Math.exp(-dt * 5);
        spinYaw *= back;
        spinPitch *= back;
        moved = true;
      }

      if (inspectActive !== null) {
        const dir = inspectTarget === inspectActive ? 1 : -1;
        const dur = reducedMotion ? 0.18 : dir > 0 ? 0.52 : 0.42;
        const prevRaw = inspectRaw;
        inspectRaw = Math.min(1, Math.max(0, inspectRaw + (dir * dt) / dur));
        inspectEased = ease(inspectRaw);
        if (Math.abs(inspectRaw - prevRaw) > 1e-5) moved = true;
      }

      let pose: Pose;
      if (reveal) {
        reveal.t = Math.min(reveal.dur, reveal.t + dt);
        const t = reveal.t / reveal.dur;
        // pull straight back off the print to see the whole board, then come down to the desk
        // the light on the board starts as cool as the projector's and warms as the room comes into view
        boardLight.color.copy(coolLight).lerp(warmLight, sm(0.04, 0.5, t));
        const a = ease(sm(0, 0.58, t));
        const b = ease(sm(0.38, 1, t));
        pose = lerpPose(lerpPose(reveal.start, views.board(), a), views.desk(), b);
        if (reveal.t >= reveal.dur) reveal = null;
        cur.pos.copy(pose.pos);
        cur.look.copy(pose.look);
      } else {
        const to = views[view]();
        cur.pos.lerp(to.pos, k);
        cur.look.lerp(to.look, k);
        pose = cur;
      }
      // putting a tape in: the camera goes to the television and into its picture
      if (play && play.kind === 'tape') {
        const T1 = 0.35;
        const T2 = 1.0;
        const T3 = 1.35;
        play.t = Math.min(PLAY_TIME, Math.max(0, play.t + dt * play.dir * (play.dir > 0 ? 1 : 1.7)));
        const t = play.t;
        const tp = tapes.get(play.frame)!;
        const a = ease(sm(0, T1, t));
        const b = ease(sm(T1, T2, t));
        const c = ease(sm(T2, T3, t));
        const outPos = tp.home.clone().add(new THREE.Vector3(0, 0, 128 * a));
        const front = slotWorld.clone().addScaledVector(tvNormal, TAPE.d / 2 + 70);
        const inside = slotWorld.clone().addScaledVector(tvNormal, -TAPE.d / 2 - 8);
        const pos = outPos.lerp(front, b);
        pos.y += Math.sin(Math.PI * b) * 90;
        pos.lerp(inside, c);
        tp.group.position.copy(pos);
        tp.group.quaternion.identity().slerp(tvQuat, b);
        tp.group.rotateX(-Math.sin(Math.PI * b) * 0.25); // tipped as it is carried
        tp.out = 0;
        tp.vel = 0;
        flapPivot.rotation.x = 1.35 * Math.sin(Math.PI * sm(T2 - 0.08, T3 + 0.12, t));
        if (!clicked && ((play.dir > 0 && t >= T3) || (play.dir < 0 && t <= T3))) {
          clicked = true;
          justClicked = true;
        }
        const on = play.dir > 0 && t >= T3 ? 1 : 0;
        if (on) {
          const kk = items.findIndex((it) => it.frame === play!.frame);
          if (shown !== play.frame) {
            shown = play.frame;
            screenMat.map = tvSlides[kk];
            displayMat.map = displayTex(`CH ${String(kk + 1).padStart(2, '0')}`);
            flickT = 0;
          }
        }
        const into = ease(sm(T3 + 0.05, PLAY_TIME - 0.05, t));
        if (into > 0) {
          // square on to the set, its picture a good size in the middle of the view: the page lifts it out from there
          const dTv = Math.max(SCR.h / 2 / (tanV * 0.6), SCR.w / 2 / (tanV * aspect * 0.72));
          const tvPose: Pose = { pos: screenWorld.clone().addScaledVector(tvNormal, dTv), look: screenWorld.clone() };
          pose = lerpPose(pose, tvPose, into);
        }
        moved = true;
        if (play.dir < 0 && t <= 0) {
          tp.group.position.copy(tp.home);
          tp.group.quaternion.identity();
          flapPivot.rotation.x = 0;
          play = null;
        }
      }
      // the pointer turns the head a little (dampened while reading an inspected item)
      const camPar = 1 - inspectEased * 0.55;
      const dist = pose.pos.distanceTo(pose.look);
      camera.position.copy(pose.pos).add(new THREE.Vector3(smoothP.x * dist * 0.02 * camPar, smoothP.y * dist * 0.012 * camPar, 0));
      camera.lookAt(pose.look.clone().add(new THREE.Vector3(smoothP.x * dist * 0.035 * camPar, smoothP.y * dist * 0.03 * camPar, 0)));
      camera.updateMatrixWorld();

      // a print taken down off the board: it comes off its pins and up to you until its picture fills the view
      if (play && play.kind === 'print') {
        play.t = Math.min(PRINT_TIME, Math.max(0, play.t + dt * play.dir * (play.dir > 0 ? 1 : 1.5)));
        const t = play.t;
        const pr = prints.get(play.frame)!;
        const a = ease(sm(0, 0.22, t));
        const b = ease(sm(0.1, PRINT_TIME, t));
        const d = Math.max((pr.h * PRINT_PIC.h) / 2 / (tanV * 0.6), (pr.w * PRINT_PIC.w) / 2 / (tanV * aspect * 0.72));
        const target = camera.position.clone().addScaledVector(camera.getWorldDirection(new THREE.Vector3()), d);
        board.worldToLocal(target);
        const off = pr.base.clone();
        off.z += 24 * a;
        pr.group.position.lerpVectors(off, target, b);
        printFrom.setFromEuler(new THREE.Euler(0, 0, pr.rot * (1 - a)));
        pr.group.quaternion.copy(printFrom).slerp(camera.quaternion, b);
        pr.group.rotateX(Math.sin(Math.PI * b) * 0.22); // it swings a little on the way
        pr.group.scale.setScalar(1);
        pr.mat.emissive.setScalar(0.4 * ease(sm(0.25, PRINT_TIME, t)));
        moved = true;
        if (!clicked && play.dir > 0 && t > 0.05) {
          clicked = true;
          justClicked = true; // the pin comes out
        }
        if (play.dir < 0 && t <= 0) {
          pr.group.position.copy(pr.base);
          pr.group.rotation.set(0, 0, pr.rot);
          pr.mat.emissive.setScalar(0);
          play = null;
        }
      }

      if (inspectActive !== null) {
        const item = inspectables[inspectActive];
        if (inspectTarget === null && inspectRaw <= 0) {
          item.group.position.copy(item.basePos);
          item.group.quaternion.copy(item.baseQuat);
          item.group.scale.setScalar(1);
          setGroupLayer(item.group, 0);
          pencil.position.y = pencilBaseY;
          noteShadowMat.opacity = 0;
          inspectActive = null;
          inspectEased = 0;
          moved = true;
        } else {
          const fillW = aspect < 0.9 ? 0.9 : 0.84;
          const fillH = aspect < 0.9 ? 0.72 : 0.78;
          const d = Math.max(item.width / 2 / (tanV * aspect * fillW), item.height / 2 / (tanV * fillH));
          camForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
          camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
          camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);

          const tiltAmt = reducedMotion ? 0 : inspectEased;
          // turned by dragging, plus a small lean toward the pointer
          tiltEuler.set(spinPitch * inspectEased - smoothP.y * 0.055 * tiltAmt, spinYaw * inspectEased + smoothP.x * 0.075 * tiltAmt, 0, 'YXZ');
          tiltQ.setFromEuler(tiltEuler);
          targetQuat.copy(camera.quaternion).multiply(tiltQ).multiply(rx90);

          const visH = 2 * d * tanV;
          localCenter.set(0, item.centerY, 0).applyQuaternion(targetQuat);
          targetPos
            .copy(camera.position)
            .addScaledVector(camForward, d)
            .addScaledVector(camUp, -visH * 0.015)
            .sub(localCenter);

          item.group.position.copy(item.basePos).lerp(targetPos, inspectEased);
          item.group.quaternion.copy(item.baseQuat).slerp(targetQuat, inspectEased);
          item.group.scale.setScalar(1);
          item.group.updateMatrixWorld(true);

          if (inspectActive === 'notebook') {
            pencil.position.y = THREE.MathUtils.lerp(pencilBaseY, 4.2, sm(0.05, 0.35, inspectEased));
          } else {
            noteShadowMat.opacity = 0.45 * inspectEased;
          }

          inspectAmbient.color.copy(inspAmbDesk).lerp(inspAmbRead, inspectEased);
          inspectAmbient.intensity = THREE.MathUtils.lerp(0.3, 1.65, inspectEased);
          inspectHemi.color.copy(inspHemiSkyDesk).lerp(inspHemiSkyRead, inspectEased);
          inspectHemi.groundColor.copy(inspHemiGndDesk).lerp(inspHemiGndRead, inspectEased);
          inspectHemi.intensity = THREE.MathUtils.lerp(0.55, 0.75, inspectEased);
          inspectLamp.intensity = THREE.MathUtils.lerp(6.5, 0, inspectEased);
          inspectKey.color.copy(inspKeyDesk).lerp(inspKeyRead, inspectEased);
          inspectKey.intensity = THREE.MathUtils.lerp(0.22, 1.15, inspectEased);
          keyReadPos
            .copy(camera.position)
            .addScaledVector(camRight, -d * 0.45)
            .addScaledVector(camUp, d * 0.55)
            .addScaledVector(camForward, -d * 0.25);
          inspectKey.position.copy(inspKeyDeskPos).lerp(keyReadPos, inspectEased);
          inspectKey.target.position.copy(item.group.position);
          inspectKey.target.updateMatrixWorld();
        }
      }

      // subtle hover lift on inspectables while lying on the desk
      for (const key of ['notebook', 'sheet'] as const) {
        const it = inspectables[key];
        it.hover += (it.hoverTo - it.hover) * (1 - Math.exp(-dt * 9));
        if (inspectActive !== key) {
          const liftAmt = key === 'notebook' ? 2.5 : 3.5;
          const scaleAmt = key === 'notebook' ? 0.014 : 0.016;
          it.group.position.y = it.basePos.y + it.hover * liftAmt;
          it.group.scale.setScalar(1 + it.hover * scaleAmt);
          if (key === 'notebook' && inspectActive !== 'notebook') {
            pencil.position.y = pencilBaseY + it.hover * liftAmt;
          }
        }
      }

      // tapes: the one under the pointer slides part way out of the rack, on a spring, as if a finger drew it
      for (const [f, tp] of tapes) {
        if (play && play.frame === f) continue;
        const goal = tp.to * 62;
        const steps = Math.max(1, Math.ceil(dt / 0.008));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          tp.vel += (260 * (goal - tp.out) - 22 * tp.vel) * h;
          tp.out += tp.vel * h;
        }
        tp.wobble *= Math.exp(-dt * 5);
        if (Math.abs(goal - tp.out) > 0.05 || Math.abs(tp.vel) > 0.05) moved = true;
        tp.group.position.set(tp.home.x, tp.home.y + Math.max(0, tp.out) * 0.03, tp.home.z + tp.out);
        tp.group.rotation.set(-Math.max(0, tp.out) * 0.0009, Math.sin(now * 26) * 0.018 * tp.wobble, 0);
      }
      for (const [f, p] of prints) {
        if (play && play.kind === 'print' && play.frame === f) continue;
        p.lift += (p.to - p.lift) * (1 - Math.exp(-dt * 9));
        p.group.position.set(p.base.x, p.base.y + p.lift * 3, p.base.z + p.lift * 8);
        p.group.scale.setScalar(1 + p.lift * 0.025);
      }
      // the television comes on with a flicker when there is something to show
      flickT += dt;
      const playing = play !== null && play.kind === 'tape' && play.dir > 0 && play.t >= 1.35;
      const off = play !== null && play.kind === 'tape' && play.dir < 0;
      const target = off ? 0.06 : playing ? 1.2 : shown >= 0 ? 1 : 0.3;
      screenB += (target - screenB) * (1 - Math.exp(-dt * 10));
      const flick = shown >= 0 && flickT < 0.18 ? 0.55 + 0.45 * Math.abs(Math.sin(flickT * 90)) : 1;
      const b = screenB * flick * (0.985 + 0.015 * Math.sin(now * 37));
      screenMat.color.setRGB(b * 1.02, b * 1.0, b * 0.96);
      glow.intensity = shown >= 0 ? b * 1.4 : 0;
      void hovered;
      return moved;
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
  desk.update(0, new THREE.Vector2(), 0);
  return desk;
}
