import * as THREE from 'three';
import { stripFrag, stripVert } from './shaders';
import { FILM, PITCH } from './world';

// A 35 mm cassette, the way it sits on a desk before the film is loaded: a metal shell with a
// printed label, two ends, the spool's knob on top and a felt-lined lip the leader comes out of.
// Real proportions, in millimetres. The leader is drawn with the film's own shader.

const R = 12.5; // shell radius
const BODY = 38; // shell height
const SLIT_ANGLE = 0.55; // where the lip sits around the shell (radians from +x, toward the viewer)
export const LEADER_MAX = 1400; // the longest the leader is ever pulled, mm

const SERIF = '"Instrument Serif", Georgia, serif';
const MONO = '"Geist Mono", ui-monospace, monospace';

/** The label wrapped around the shell. Our own design: nothing borrowed from a real brand. */
function drawLabel() {
  const w = 2048;
  const h = 992; // the shell's circumference : height
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // a printed tin: deep warm grey with a soft sheen of wear
  g.fillStyle = '#34302b';
  g.fillRect(0, 0, w, h);
  const wear = g.createLinearGradient(0, 0, 0, h);
  wear.addColorStop(0, 'rgba(255,255,255,0.03)');
  wear.addColorStop(0.5, 'rgba(255,255,255,0)');
  wear.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = wear;
  g.fillRect(0, 0, w, h);
  // cream bands top and bottom
  g.fillStyle = '#d9cfbd';
  g.fillRect(0, 70, w, 10);
  g.fillRect(0, h - 80, w, 10);
  // the face, which turns toward the viewer
  g.fillStyle = '#e9e0cf';
  g.textBaseline = 'alphabetic';
  g.font = `400 300px ${SERIF}`;
  g.fillText('Auvry', 190, 560);
  g.font = `500 64px ${MONO}`;
  g.fillStyle = 'rgba(233,224,207,0.72)';
  g.fillText('200', 196, 700);
  g.fillText('35 MM · 36', 196, 790);
  // a single quiet accent
  g.fillStyle = '#a8775a';
  g.fillRect(196, 830, 120, 8);
  // the back: the specifications and a barcode, as on any cassette
  g.fillStyle = 'rgba(233,224,207,0.5)';
  g.font = `400 40px ${MONO}`;
  ['COLOUR NEGATIVE FILM', 'PROCESS C-41', 'ISO 200/24°', 'ANDY SARNE'].forEach((t, i) => g.fillText(t, 1160, 300 + i * 62));
  g.fillStyle = 'rgba(233,224,207,0.65)';
  let x = 1160;
  let seed = 7;
  while (x < 1700) {
    seed = (seed * 16807) % 2147483647;
    const bw = 4 + (seed % 4) * 4;
    if (seed % 3) g.fillRect(x, 600, bw, 150);
    x += bw + 6;
  }
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 8;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

export interface Canister {
  scene: THREE.Scene;
  group: THREE.Group;
  leader: THREE.Mesh;
  leaderUniforms: Record<string, THREE.IUniform>;
  /** Where the leader leaves the lip, in the group's space. */
  slit: THREE.Vector3;
  /** Pull `length` mm of leader out of the lip; `taut` 0 hangs loose, 1 drawn straight. */
  setLeader(length: number, taut: number): void;
  dispose(): void;
}

export function createCanister(stripUniforms: Record<string, THREE.IUniform>): Canister {
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  scene.add(group);

  // light: a warm key from the upper left, a cool fill, a rim from behind on the right
  scene.add(new THREE.AmbientLight(0xffe2bd, 0.3));
  const key = new THREE.DirectionalLight(0xffd59c, 3.6); // a tungsten lamp
  key.position.set(-60, 90, 120);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xc9d4ff, 0.45);
  fill.position.set(80, -20, 60);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffb866, 2.6); // the warm edge light that picks out the shape
  rim.position.set(60, 40, -90);
  scene.add(rim);

  const label = drawLabel();
  const disposables: { dispose(): void }[] = [label];
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    disposables.push(geo, mat);
    const m = new THREE.Mesh(geo, mat);
    group.add(m);
    return m;
  };

  // the shell: the label's face turned toward the viewer
  const shell = mesh(
    new THREE.CylinderGeometry(R, R, BODY, 96, 1, true),
    new THREE.MeshStandardMaterial({ map: label, metalness: 0.35, roughness: 0.48 }),
  );
  // the label's face (about a quarter of the way round the texture) toward the viewer
  shell.rotation.y = -0.27 * Math.PI * 2 + 0.35;

  // the two ends: pressed steel, rolled at the rim
  const endMat = new THREE.MeshStandardMaterial({ color: 0x1b1916, metalness: 0.8, roughness: 0.38 });
  for (const s of [1, -1]) {
    const rimGeo = new THREE.CylinderGeometry(R + 0.7, R + 0.7, 2.2, 96);
    const end = mesh(rimGeo, endMat);
    end.position.y = s * (BODY / 2 + 1.1);
    const roll = mesh(new THREE.TorusGeometry(R + 0.55, 0.65, 12, 96), endMat);
    roll.rotation.x = Math.PI / 2;
    roll.position.y = s * (BODY / 2 + 2.2);
  }
  // the spool: a ridged knob on top, a stub below
  const knobMat = new THREE.MeshStandardMaterial({ color: 0x141210, metalness: 0.1, roughness: 0.62 });
  const knob = mesh(new THREE.CylinderGeometry(4.3, 4.3, 6.5, 24), knobMat);
  knob.position.y = BODY / 2 + 2.2 + 3.25;
  const knobTop = mesh(new THREE.CylinderGeometry(2.1, 2.1, 0.4, 24), new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 }));
  knobTop.position.y = knob.position.y + 3.3;
  const stub = mesh(new THREE.CylinderGeometry(3.6, 3.6, 1.8, 24), knobMat);
  stub.position.y = -(BODY / 2 + 2.2 + 0.9);

  // the lip: a flat steel throat, lined with black felt, standing out from the shell
  const lipAngle = SLIT_ANGLE;
  const lip = new THREE.Group();
  group.add(lip);
  lip.rotation.y = -lipAngle;
  const throat = new THREE.Mesh(new THREE.BoxGeometry(6, BODY + 1.2, 3.4), endMat);
  disposables.push(throat.geometry);
  throat.position.set(R + 1.4, 0, 1.1);
  lip.add(throat);
  const felt = new THREE.Mesh(new THREE.BoxGeometry(1.6, BODY - 1, 0.9), new THREE.MeshStandardMaterial({ color: 0x070606, roughness: 1 }));
  disposables.push(felt.geometry, felt.material as THREE.Material);
  felt.position.set(R + 4.45, 0, 1.1);
  lip.add(felt);
  const slit = new THREE.Vector3(R + 4.6, 0, 1.1).applyAxisAngle(new THREE.Vector3(0, 1, 0), -lipAngle);

  // the leader: the film's own shader, showing only fogged leader, with the tongue cut at its end
  const leaderUniforms: Record<string, THREE.IUniform> = {};
  for (const [k, u] of Object.entries(stripUniforms)) {
    const v = u.value as { clone?: () => unknown };
    leaderUniforms[k] = { value: v && typeof v === 'object' && !(v instanceof THREE.Texture) && v.clone ? v.clone() : u.value };
  }
  leaderUniforms.uOffset.value = -Math.ceil(LEADER_MAX / PITCH) - 6; // every frame on it is leader
  leaderUniforms.uOnly.value = -1;
  leaderUniforms.uLit.value = 1;
  leaderUniforms.uPlayFrame.value = -1;
  leaderUniforms.uLeader.value = new THREE.Vector3(0, LEADER_MAX, 1);
  const SEG = 280;
  const leaderGeo = new THREE.PlaneGeometry(LEADER_MAX, FILM, SEG, 1);
  const lpos = leaderGeo.getAttribute('position') as THREE.BufferAttribute;
  const luv = leaderGeo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < luv.count; i++) luv.setXY(i, luv.getX(i) * LEADER_MAX, luv.getY(i) * FILM);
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
    const L = Math.max(0, Math.min(LEADER_MAX, length));
    // the part still inside the shell is clipped away; the film slides along its own length
    leaderUniforms.uLeader.value.x = LEADER_MAX - L;
    const arr = lpos.array as Float32Array;
    for (let i = 0; i < lpos.count; i++) {
      const u = rest[i * 3] + LEADER_MAX / 2; // 0..LEADER_MAX along the film
      const out = u - (LEADER_MAX - L); // mm out of the lip; below zero it is still inside, and clipped
      const o = Math.max(0, out);
      // a loose leader bows toward the viewer and sags; drawn out it runs straight
      const bow = (1 - taut) * Math.sin(Math.min(1, o / Math.max(L, 1)) * Math.PI) * Math.min(L, 120) * 0.12;
      arr[i * 3] = slit.x + out;
      arr[i * 3 + 1] = rest[i * 3 + 1] - (1 - taut) * o * o * 0.00035;
      arr[i * 3 + 2] = slit.z + bow;
    }
    lpos.needsUpdate = true;
  };
  setLeader(30, 0);

  return {
    scene,
    group,
    leader,
    leaderUniforms,
    slit,
    setLeader,
    dispose() {
      disposables.forEach((d) => d.dispose());
      leaderGeo.dispose();
      leaderMat.dispose();
    },
  };
}
