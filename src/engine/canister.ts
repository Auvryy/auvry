import * as THREE from 'three';
import { stripFrag, stripVert } from './shaders';
import { FILM_H, FRAME_COUNT, PITCH, type StripAtlasResources } from './stripAtlas';

// Monochrome 35mm metal cassette whose emerging film uses the EXACT same stripFrag
// shader & atlas as the continuous running film roll for a seamless zero-stop handoff.

const R = 12.5;
const BODY = 38;
const SLIT_ANGLE = 0.55;
export const LEADER_MAX = 1400; // generous continuous length fed during hold + thread
export const LEADER_TONGUE_LEN = 56; // tapered leader ahead of Frame 1 (cell 10)

const SERIF = '"Instrument Serif", Georgia, serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

function drawCanisterLabel(): THREE.CanvasTexture {
  const w = 2048;
  const h = 992;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;

  g.fillStyle = '#141E38';
  g.fillRect(0, 0, w, h);

  const sheen = g.createLinearGradient(0, 0, 0, h);
  sheen.addColorStop(0, 'rgba(196, 222, 255, 0.11)');
  sheen.addColorStop(0.45, 'rgba(128, 174, 242, 0.03)');
  sheen.addColorStop(0.58, 'rgba(10, 14, 28, 0.08)');
  sheen.addColorStop(1, 'rgba(8, 12, 24, 0.28)');
  g.fillStyle = sheen;
  g.fillRect(0, 0, w, h);

  g.fillStyle = 'rgba(186, 214, 255, 0.036)';
  for (let y = 0; y < h; y += 6) {
    if ((y * 7) % 13 < 4) g.fillRect(0, y, w, 1);
  }

  g.fillStyle = '#DCE8FF';
  g.fillRect(0, 68, w, 9);
  g.fillRect(0, h - 77, w, 9);

  g.fillStyle = '#6E9CE2';
  g.fillRect(0, 92, w, 3);
  g.fillRect(0, h - 95, w, 3);

  g.fillStyle = '#F4F8FF';
  g.textBaseline = 'alphabetic';
  g.font = `400 202px ${SERIF}`;
  g.fillText('Auvry', 184, 540);

  g.font = `500 46px ${MONO}`;
  g.fillStyle = 'rgba(168, 204, 252, 0.94)';
  g.fillText('400', 188, 662);
  g.fillStyle = 'rgba(148, 188, 244, 0.86)';
  g.fillText('35 MM · COLOR', 188, 734);

  g.fillStyle = '#7AAAEF';
  g.fillRect(188, 772, 114, 6);

  g.fillStyle = 'rgba(216, 232, 255, 0.66)';
  g.font = `400 39px ${MONO}`;
  ['COLOR NEGATIVE', 'TWILIGHT EMULSION', 'ISO 400 / 27°', 'ANDY SARNE'].forEach((line, i) => {
    g.fillText(line, 1160, 298 + i * 62);
  });

  g.fillStyle = 'rgba(216, 232, 255, 0.78)';
  let x = 1160;
  let seed = 11;
  while (x < 1700) {
    seed = (seed * 16807) % 2147483647;
    const bw = 4 + (seed % 4) * 4;
    if (seed % 3) g.fillRect(x, 600, bw, 148);
    x += bw + 6;
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.wrapS = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

export interface Canister {
  scene: THREE.Scene;
  group: THREE.Group;
  leader: THREE.Mesh;
  leaderUniforms: Record<string, THREE.IUniform>;
  slit: THREE.Vector3;
  setLeader(length: number, taut: number): void;
  setTime(time: number): void;
  /** Exact offset value corresponding to strip coordinates on the canister leader. */
  readonly baseOffset: number;
  dispose(): void;
}

export function createCanister(atlas: StripAtlasResources): Canister {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  scene.add(group);

  // Twilight sapphire-silver darkroom studio lighting (Color Mode by default)
  scene.add(new THREE.AmbientLight(0xc2d6f6, 0.44));

  const key = new THREE.DirectionalLight(0xf2f7ff, 3.3);
  key.position.set(-60, 90, 120);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0x5a86d0, 0.85);
  fill.position.set(80, -20, 60);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0x96c4fa, 2.9);
  rim.position.set(60, 40, -90);
  scene.add(rim);

  const topKicker = new THREE.DirectionalLight(0xe0eaff, 0.95);
  topKicker.position.set(0, 120, 30);
  scene.add(topKicker);

  const label = drawCanisterLabel();
  const disposables: { dispose(): void }[] = [label];

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    disposables.push(geo, mat);
    const mesh = new THREE.Mesh(geo, mat);
    group.add(mesh);
    return mesh;
  };

  const shell = addMesh(
    new THREE.CylinderGeometry(R, R, BODY, 96, 1, true),
    new THREE.MeshStandardMaterial({ map: label, metalness: 0.42, roughness: 0.44 }),
  );
  shell.rotation.y = -0.27 * Math.PI * 2 + 0.30;

  const endMat = new THREE.MeshStandardMaterial({ color: 0x1d2538, metalness: 0.82, roughness: 0.32 });
  for (const s of [1, -1]) {
    const end = addMesh(new THREE.CylinderGeometry(R + 0.72, R + 0.72, 2.2, 96), endMat);
    end.position.y = s * (BODY / 2 + 1.1);
    const roll = addMesh(new THREE.TorusGeometry(R + 0.56, 0.66, 12, 96), endMat);
    roll.rotation.x = Math.PI / 2;
    roll.position.y = s * (BODY / 2 + 2.2);
  }

  const knobMat = new THREE.MeshStandardMaterial({ color: 0x16171b, metalness: 0.16, roughness: 0.58 });
  const knob = addMesh(new THREE.CylinderGeometry(4.3, 4.3, 6.5, 24), knobMat);
  knob.position.y = BODY / 2 + 2.2 + 3.25;

  const knobTop = addMesh(
    new THREE.CylinderGeometry(2.1, 2.1, 0.42, 24),
    new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.88 }),
  );
  knobTop.position.y = knob.position.y + 3.3;

  const stub = addMesh(new THREE.CylinderGeometry(3.6, 3.6, 1.8, 24), knobMat);
  stub.position.y = -(BODY / 2 + 2.2 + 0.9);

  const lip = new THREE.Group();
  group.add(lip);
  lip.rotation.y = -SLIT_ANGLE;

  const throat = new THREE.Mesh(new THREE.BoxGeometry(6, BODY + 1.2, 3.4), endMat);
  disposables.push(throat.geometry);
  throat.position.set(R + 1.4, 0, 1.1);
  lip.add(throat);

  const feltMat = new THREE.MeshStandardMaterial({ color: 0x0c0d10, roughness: 1 });
  const felt = new THREE.Mesh(new THREE.BoxGeometry(1.6, BODY - 1, 0.9), feltMat);
  disposables.push(felt.geometry, feltMat);
  felt.position.set(R + 4.45, 0, 1.1);
  lip.add(felt);

  const slit = new THREE.Vector3(R + 4.6, 0, 1.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -SLIT_ANGLE);

  // Align leader so cell 10 (frame-01) starts immediately behind LEADER_TONGUE_LEN
  const baseOffset = FRAME_COUNT - 0.5 - (LEADER_MAX - LEADER_TONGUE_LEN) / PITCH;

  const leaderUniforms: Record<string, THREE.IUniform> = {
    tAtlas: { value: atlas.atlasTex },
    tHeroFrame: { value: atlas.atlasTex },
    uUseHeroTex: { value: 0.0 },
    uGrid: { value: atlas.grid },
    tEdge: { value: atlas.edgeTex },
    uEdgeRows: { value: atlas.edgeRows },
    uEdgeFirst: { value: atlas.edgeFirst },
    uOffset: { value: baseOffset },
    uFrames: { value: FRAME_COUNT },
    uFogFrom: { value: FRAME_COUNT },
    uLeader: { value: new THREE.Vector3(LEADER_MAX - 42, LEADER_MAX, 1.0) },
    uLit: { value: 1.0 },
    uTime: { value: 0 },
    uColorOn: { value: 1.0 },
  };

  const SEG = 260;
  const leaderGeo = new THREE.PlaneGeometry(LEADER_MAX, FILM_H, SEG, 1);
  const lpos = leaderGeo.getAttribute('position') as THREE.BufferAttribute;
  const luv = leaderGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < luv.count; i++) {
    luv.setXY(i, luv.getX(i) * LEADER_MAX, luv.getY(i) * FILM_H);
  }
  const rest = Float32Array.from(lpos.array as Float32Array);

  const leaderMat = new THREE.ShaderMaterial({
    vertexShader: stripVert,
    fragmentShader: stripFrag,
    uniforms: leaderUniforms,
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

  const leader = new THREE.Mesh(leaderGeo, leaderMat);
  leader.renderOrder = 2;
  leader.frustumCulled = false;
  group.add(leader);

  const setLeader = (length: number, taut: number) => {
    const clamped = Math.max(0, Math.min(LEADER_MAX, length));
    const clipStart = LEADER_MAX - clamped;
    leaderUniforms.uLeader.value.x = clipStart;

    const arr = lpos.array as Float32Array;
    for (let i = 0; i < lpos.count; i++) {
      const u = rest[i * 3] + LEADER_MAX / 2;
      const out = u - clipStart;
      const o = Math.max(0, out);
      const bow = (1 - taut) * Math.sin(Math.min(1, o / Math.max(clamped, 1)) * Math.PI) * Math.min(clamped, 118) * 0.13;
      arr[i * 3] = slit.x + out;
      arr[i * 3 + 1] = rest[i * 3 + 1] - (1 - taut) * o * o * 0.00038;
      arr[i * 3 + 2] = slit.z + bow;
    }
    lpos.needsUpdate = true;
  };

  setLeader(42, 0);

  return {
    scene,
    group,
    leader,
    leaderUniforms,
    slit,
    baseOffset,
    setLeader,
    setTime(time: number) {
      leaderUniforms.uTime.value = time;
    },
    dispose() {
      disposables.forEach((d) => d.dispose());
      leaderGeo.dispose();
      leaderMat.dispose();
    },
  };
}
