import * as THREE from 'three';
import type { WorldLayerId } from '../content';
import {
  corridorHorizonFrag,
  corridorPlaneFrag,
  corridorSpriteFrag,
  corridorVert,
  corridorWordFrag,
} from './shaders';

export interface CorridorSharedUniforms {
  uRes: { value: THREE.Vector2 };
  uPx: { value: number };
  uTime: { value: number };
  uMotion: { value: number };
  uPointerUv: { value: THREE.Vector2 };
  uColorOrigin: { value: THREE.Vector2 };
  uColorRadius: { value: number };
  uColorFrom: { value: number };
  uColorTo: { value: number };
}

export interface CorridorLayerSource {
  id: WorldLayerId;
  tex: THREE.Texture;
  imgAspect: number;
  shadow: number;
  mid: number;
  hi: number;
}

interface DriftingSprite {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  baseX: number;
  baseY: number;
  z: number;
  speed: number;
  phase: number;
}

interface DriftingWord {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  tex: THREE.CanvasTexture;
  baseX: number;
  baseY: number;
  z: number;
  speed: number;
  phase: number;
  dissolving: boolean;
  dissolve: number;
}

const CORRIDOR_WORDS: { text: string; italic?: boolean; mono?: boolean; accent?: number }[] = [
  { text: 'Still', italic: true },
  { text: 'FORM', mono: true },
  { text: 'Light' },
  { text: 'Echo', italic: true, accent: 0.7 },
  { text: 'DRIFT', mono: true },
  { text: 'Silence', italic: true },
  { text: 'Frame' },
  { text: 'DEPTH', mono: true, accent: 0.5 },
  { text: 'Grain', italic: true },
  { text: 'Memory' },
  { text: 'SHADE', mono: true },
  { text: 'Trace', italic: true, accent: 0.8 },
  { text: 'Quiet' },
  { text: 'Craft', italic: true },
];

const Z_FAR = -228;
const Z_NEAR = 22;

function createWordTexture(text: string, italic = false, mono = false): { tex: THREE.CanvasTexture; aspect: number } {
  const w = 768;
  const h = 220;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, w, h);

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#F2F5FA';
  if (mono) {
    g.font = '400 72px "Geist Mono", ui-monospace, monospace';
    // Track out mono letters cleanly
    const spaced = text.split('').join(' ');
    g.fillText(spaced, w * 0.5, h * 0.52);
  } else {
    g.font = `${italic ? 'italic ' : ''}400 132px "Instrument Serif", Georgia, serif`;
    g.fillText(text, w * 0.5, h * 0.52);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return { tex, aspect: w / h };
}

/**
 * 3D Perspective Depth-Plane Corridor ("Alter" mode) rendered directly inside
 * the shared WebGL pipeline so it inherits film grain, ASCII magic, and radial Color/Mono waves.
 */
export class AlterCorridor {
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.PerspectiveCamera(56, 1, 0.5, 520);

  private uMasterAlpha = { value: 0 };
  private horizonMesh: THREE.Mesh | null = null;
  private floorMesh: THREE.Mesh | null = null;
  private ceilMesh: THREE.Mesh | null = null;
  private anchorMesh: THREE.Mesh | null = null;
  private sprites: DriftingSprite[] = [];
  private words: DriftingWord[] = [];
  private disposables: { dispose(): void }[] = [];
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();

  build(
    sources: CorridorLayerSource[],
    asciiTex: THREE.CanvasTexture,
    asciiCount: number,
    shared: CorridorSharedUniforms,
    author: string,
  ) {
    this.dispose();

    const commonUniforms = {
      uRes: shared.uRes,
      uTime: shared.uTime,
      uMotion: shared.uMotion,
      uMasterAlpha: this.uMasterAlpha,
      uColorOrigin: shared.uColorOrigin,
      uColorRadius: shared.uColorRadius,
      uColorFrom: shared.uColorFrom,
      uColorTo: shared.uColorTo,
    };

    // 1. Far horizon void plane filling the perspective frustum behind everything
    const horizonGeo = new THREE.PlaneGeometry(540, 360, 1, 1);
    const horizonMat = new THREE.ShaderMaterial({
      vertexShader: corridorVert,
      fragmentShader: corridorHorizonFrag,
      uniforms: { ...commonUniforms },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.horizonMesh = new THREE.Mesh(horizonGeo, horizonMat);
    this.horizonMesh.position.set(0, 0, -250);
    this.horizonMesh.renderOrder = 0;
    this.horizonMesh.frustumCulled = false;
    this.scene.add(this.horizonMesh);
    this.disposables.push(horizonGeo, horizonMat);

    // 2. Minimal receding architectural floor & ceiling depth planes
    const planeGeo = new THREE.PlaneGeometry(170, 270, 1, 1);
    const planeMat = new THREE.ShaderMaterial({
      vertexShader: corridorVert,
      fragmentShader: corridorPlaneFrag,
      uniforms: { ...commonUniforms },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    this.floorMesh = new THREE.Mesh(planeGeo, planeMat);
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.set(0, -24, -112);
    this.floorMesh.renderOrder = 1;
    this.floorMesh.frustumCulled = false;
    this.scene.add(this.floorMesh);

    this.ceilMesh = new THREE.Mesh(planeGeo, planeMat);
    this.ceilMesh.rotation.x = Math.PI / 2;
    this.ceilMesh.position.set(0, 24, -112);
    this.ceilMesh.renderOrder = 1;
    this.ceilMesh.frustumCulled = false;
    this.scene.add(this.ceilMesh);
    this.disposables.push(planeGeo, planeMat);

    // 3. Quiet distant author anchor floating calmly near the horizon
    const anchor = createWordTexture(author, true, false);
    const anchorGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    const anchorMat = new THREE.ShaderMaterial({
      vertexShader: corridorVert,
      fragmentShader: corridorWordFrag,
      uniforms: {
        ...commonUniforms,
        tWord: { value: anchor.tex },
        tAscii: { value: asciiTex },
        uAsciiCount: { value: asciiCount },
        uPx: shared.uPx,
        uDissolve: { value: 0 },
        uAccent: { value: 0.25 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.anchorMesh = new THREE.Mesh(anchorGeo, anchorMat);
    const ah = 14;
    this.anchorMesh.scale.set(ah * anchor.aspect, ah, 1);
    this.anchorMesh.position.set(0, 1.5, -138);
    this.anchorMesh.renderOrder = 2;
    this.anchorMesh.frustumCulled = false;
    this.scene.add(this.anchorMesh);
    this.disposables.push(anchorGeo, anchorMat, anchor.tex);

    // 4. Organic darkroom artwork planes gliding forward along staggered left/right corridor lanes
    // (Skip rectangular paper plates so every floating 3D motif has a pure organic silhouette)
    const organicSources = sources.filter(
      (s) => s.id !== 'aboutLeafPlate' && s.id !== 'aboutTornStrip',
    );
    const spriteGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    this.disposables.push(spriteGeo);

    const spriteLanes: { x: number; y: number; h: number; opacity: number; speed: number }[] = [
      { x: -28, y: -2, h: 32, opacity: 0.76, speed: 19 },
      { x: 29, y: 5, h: 28, opacity: 0.70, speed: 17 },
      { x: -34, y: 9, h: 28, opacity: 0.66, speed: 21 },
      { x: 25, y: -7, h: 30, opacity: 0.68, speed: 18 },
      { x: -24, y: 7, h: 24, opacity: 0.64, speed: 20 },
      { x: 32, y: -4, h: 26, opacity: 0.60, speed: 16 },
    ];

    organicSources.forEach((src, i) => {
      const lane = spriteLanes[i % spriteLanes.length];
      const mat = new THREE.ShaderMaterial({
        vertexShader: corridorVert,
        fragmentShader: corridorSpriteFrag,
        uniforms: {
          ...commonUniforms,
          tLayer: { value: src.tex },
          tAscii: { value: asciiTex },
          uAsciiCount: { value: asciiCount },
          uOpacity: { value: lane.opacity },
          uShadowColor: { value: new THREE.Color(src.shadow) },
          uMidColor: { value: new THREE.Color(src.mid) },
          uHighlightColor: { value: new THREE.Color(src.hi) },
          uPx: shared.uPx,
          uPointerUv: shared.uPointerUv,
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });
      const mesh = new THREE.Mesh(spriteGeo, mat);
      mesh.scale.set(lane.h * src.imgAspect, lane.h, 1);
      const z = Z_FAR + ((i + 0.35) / Math.max(1, organicSources.length)) * (Z_NEAR - Z_FAR);
      mesh.position.set(lane.x, lane.y, z);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.disposables.push(mat);
      this.sprites.push({
        mesh,
        mat,
        baseX: lane.x,
        baseY: lane.y,
        z,
        speed: lane.speed,
        phase: i * 1.37,
      });
    });

    // 5. Drifting whispered words emerging from afar and approaching the camera
    const wordGeo = new THREE.PlaneGeometry(1, 1, 1, 1);
    this.disposables.push(wordGeo);

    CORRIDOR_WORDS.forEach((spec, i) => {
      const { tex, aspect } = createWordTexture(spec.text, spec.italic, spec.mono);
      const mat = new THREE.ShaderMaterial({
        vertexShader: corridorVert,
        fragmentShader: corridorWordFrag,
        uniforms: {
          ...commonUniforms,
          tWord: { value: tex },
          tAscii: { value: asciiTex },
          uAsciiCount: { value: asciiCount },
          uPx: shared.uPx,
          uDissolve: { value: 0 },
          uAccent: { value: spec.accent ?? 0 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      });

      const side = i % 2 === 0 ? -1 : 1;
      const laneTier = i % 3;
      const baseX = side * (10.5 + laneTier * 7.6 + ((i * 3.1) % 3.8));
      const baseY = ((i * 7.3) % 19.0) - 9.2;
      const wh = spec.mono ? 5.2 : 7.0;
      const z = Z_FAR + (i / CORRIDOR_WORDS.length) * (Z_NEAR - Z_FAR);

      const mesh = new THREE.Mesh(wordGeo, mat);
      mesh.scale.set(wh * aspect, wh, 1);
      mesh.position.set(baseX, baseY, z);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.disposables.push(mat, tex);

      this.words.push({
        mesh,
        mat,
        tex,
        baseX,
        baseY,
        z,
        speed: 25 + (i % 4) * 3.2,
        phase: i * 0.91,
        dissolving: false,
        dissolve: 0,
      });
    });
  }

  resize(aspect: number) {
    this.cam.aspect = Math.max(0.4, aspect);
    this.cam.fov = aspect < 0.72 ? 68 : 56;
    this.cam.updateProjectionMatrix();
  }

  update(dt: number, now: number, alterT: number, pointer: THREE.Vector2, reducedMotion: boolean) {
    this.uMasterAlpha.value = alterT;

    const px = reducedMotion ? 0 : pointer.x;
    const py = reducedMotion ? 0 : pointer.y;

    // Gentle camera look + subtle corridor sway as you stare down the depth plane
    const swayX = reducedMotion ? 0 : Math.sin(now * 0.34) * 1.15;
    const swayY = reducedMotion ? 0 : Math.cos(now * 0.27) * 0.75;
    this.cam.position.set(px * 4.2 + swayX, py * 2.4 + swayY, 16 + (1 - alterT) * 14);
    this.cam.lookAt(px * 1.4, py * 0.8, -140);
    this.cam.updateMatrixWorld();

    const moveScale = reducedMotion ? 0 : 1;

    // Advance darkroom artwork planes smoothly from vanishing point toward viewer
    for (const s of this.sprites) {
      s.z += s.speed * dt * moveScale;
      if (s.z > Z_NEAR) {
        s.z = Z_FAR + (s.z - Z_NEAR);
      }
      const bobX = Math.sin(now * 0.45 + s.phase) * 0.9 * moveScale;
      const bobY = Math.cos(now * 0.38 + s.phase) * 0.8 * moveScale;
      s.mesh.position.set(s.baseX + bobX, s.baseY + bobY, s.z);
      s.mesh.renderOrder = Math.round(500 + s.z * 2);
    }

    // Advance whispered words smoothly toward the viewer + progress any click-to-dissolve bursts
    for (const w of this.words) {
      w.z += w.speed * dt * moveScale;
      if (w.dissolving) {
        w.dissolve += dt / 0.62;
        if (w.dissolve >= 1) {
          w.dissolving = false;
          w.dissolve = 0;
          w.z = Z_FAR - Math.random() * 14;
        }
        w.mat.uniforms.uDissolve.value = Math.min(1, w.dissolve);
      } else if (w.z > Z_NEAR) {
        w.z = Z_FAR + (w.z - Z_NEAR);
      }
      const driftX = Math.sin(now * 0.52 + w.phase) * 0.55 * moveScale;
      const driftY = Math.cos(now * 0.44 + w.phase) * 0.45 * moveScale;
      w.mesh.position.set(w.baseX + driftX, w.baseY + driftY, w.z);
      w.mesh.renderOrder = Math.round(600 + w.z * 2);
    }
  }

  /** Raycast against approaching word planes — returns true if a word was clicked & dissolved. */
  tryClickWord(clientX: number, clientY: number, viewW: number, viewH: number): boolean {
    if (this.uMasterAlpha.value < 0.5 || this.words.length === 0) return false;
    this.ndc.set((clientX / Math.max(1, viewW)) * 2 - 1, -(clientY / Math.max(1, viewH)) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.cam);

    const activeMeshes = this.words
      .filter((w) => !w.dissolving && w.z > -190 && w.z < 14)
      .map((w) => w.mesh);
    if (activeMeshes.length === 0) return false;

    const hits = this.raycaster.intersectObjects(activeMeshes, false);
    if (hits.length === 0) return false;

    const hitMesh = hits[0].object;
    const target = this.words.find((w) => w.mesh === hitMesh);
    if (!target) return false;

    target.dissolving = true;
    target.dissolve = 0.01;
    target.mat.uniforms.uDissolve.value = 0.01;
    return true;
  }

  dispose() {
    this.scene.clear();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.sprites = [];
    this.words = [];
    this.horizonMesh = null;
    this.floorMesh = null;
    this.ceilMesh = null;
    this.anchorMesh = null;
  }
}
