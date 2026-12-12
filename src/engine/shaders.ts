// All lengths on the strip are millimetres of real 35 mm film:
// 35 mm wide, a frame every 38 mm (8 perforations), a 36 x 24 mm picture.

const common = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  }
`;

export const fullscreenVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const stripVert = /* glsl */ `
  varying vec2 vFilm;   // x: mm along the strip from the centre of the view, y: mm across (0 bottom edge, 35 top)
  varying float vDepth; // mm behind the front of the drum
  varying vec2 vNdc;
  void main() {
    vFilm = uv;
    vDepth = -position.z;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vNdc = clip.xy / clip.w;
    gl_Position = clip;
  }
`;

export const stripFrag = /* glsl */ `
  uniform sampler2D tAtlas;
  uniform vec2 uGrid;        // atlas columns, rows
  uniform sampler2D tEdge;   // edge printing, one row per frame
  uniform float uEdgeRows;
  uniform float uEdgeFirst;  // frame index of the first edge row
  uniform float uOffset;     // strip position, in frames; frame n is centred when uOffset == n
  uniform float uFrames;     // frames with content of their own
  uniform float uCycle;      // after the last frame the roll repeats frames 1..uCycle
  uniform float uActive;
  uniform float uDevelop;    // 0..1, the frame under the pointer clears a little
  uniform float uMotion;
  // live picture: a video or a screenshot that pans, shown in one frame
  uniform sampler2D tPlay;
  uniform float uPlayFrame;  // which frame shows it (-1: none)
  uniform float uPlayMix;    // 0 the still print, 1 the live picture
  uniform float uPlayClear;  // 0 printed old and faded, 1 clean, as projected
  uniform vec4 uPlayCrop;    // uv scale (xy) and offset (zw) inside the picture
  // a frame taken out of the roll
  uniform float uCut;        // the frame cut from the strip (-1: none)
  uniform float uCutAmt;
  uniform float uOnly;       // draw only this frame (the piece in the hand); -1 draws the roll
  uniform float uLit;        // 0 lit by the lamp behind, 1 evenly lit
  uniform float uDim;
  uniform float uFogFrom;    // frames past this one are leader too (the cassette's tongue end)
  uniform vec3 uLeader;      // the leader out of its cassette: x clips what is still inside, y is the free end; z 1 turns it on        // the roll sinks into the dark while a frame is out
  varying vec2 vFilm;
  varying float vDepth;
  varying vec2 vNdc;

  ${common}

  const float PITCH = 38.0;
  const float WIDTH = 35.0;

  vec3 sampleCell(float cell, vec2 iuv, float bias) {
    iuv = clamp(iuv, vec2(0.004), vec2(0.996));
    vec2 c = vec2(mod(cell, uGrid.x), floor(cell / uGrid.x));
    // canvas rows run top to bottom; the texture is flipped
    vec2 auv = vec2((c.x + iuv.x) / uGrid.x, 1.0 - (c.y + 1.0 - iuv.y) / uGrid.y);
    return texture2D(tAtlas, auv, bias).rgb;
  }

  // an old print: most of the colour gone, warm cast, shallow contrast, lens fall-off
  vec3 oldPrint(vec3 img, float dev, float seed, vec2 iuv, float f) {
    float l = dot(img, vec3(0.2126, 0.7152, 0.0722));
    vec3 faded = mix(vec3(l), img, mix(0.26, 0.55, dev));
    faded = faded * vec3(1.06, 0.95, 0.78) + vec3(0.03, 0.014, 0.0);
    faded = 0.075 + 0.8 * faded;
    faded = mix(faded, faded / (faded + 0.35) * 1.35, 0.35);
    // every frame was exposed a little differently
    faded *= 0.84 + 0.2 * seed;
    vec2 q = (iuv - 0.5) * vec2(1.0, 1.25);
    faded *= 1.0 - dot(q, q) * 0.95;
    // a few frames caught light at the edge of the roll
    float leakSide = hash12(vec2(f, 3.31)) > 0.5 ? iuv.x : 1.0 - iuv.x;
    float leak = step(0.62, hash12(vec2(f, 9.7))) * smoothstep(0.42, 0.0, leakSide) * (0.6 + 0.4 * vnoise(vec2(iuv.y * 3.0, f)));
    return faded + vec3(0.55, 0.3, 0.1) * leak * 0.45;
  }

  void main() {
    float sx = vFilm.x + uOffset * PITCH + PITCH * 0.5;
    float y = vFilm.y;
    float f = floor(sx / PITCH);
    float lx = sx - f * PITCH;
    if (uOnly > -0.5 && abs(f - uOnly) > 0.5) discard;
    float aa = max(fwidth(sx), 0.02) * 0.8;

    // perforations: 8 per frame, 2.8 x 1.98 mm, rounded
    float pitch = PITCH / 8.0;
    float px = mod(lx, pitch) - pitch * 0.5;
    float dHole = min(sdRoundBox(vec2(px, y - 3.0), vec2(1.4, 0.99), 0.5),
                      sdRoundBox(vec2(px, y - 32.0), vec2(1.4, 0.99), 0.5));
    float hole = 1.0 - smoothstep(-aa, aa, dHole);
    float alpha = smoothstep(0.0, aa, y) * smoothstep(0.0, aa, WIDTH - y) * (1.0 - hole);
    if (abs(f - uCut) < 0.5) alpha *= 1.0 - uCutAmt;
    if (uLeader.z > 0.5) {
      if (vFilm.x < uLeader.x) discard;
      // the tongue: the last 62 mm of a leader are cut to half width, with a curved shoulder and a rounded tip
      float e = uLeader.y - vFilm.x;
      float top = mix(16.2, WIDTH + 1.0, smoothstep(58.0, 70.0, e));
      float dTip = sdRoundBox(vec2(e - 30.0, y - 8.1), vec2(30.0, 8.1), 4.0);
      float tongue = e < 58.0 ? 1.0 - smoothstep(-aa, aa, dTip) : 1.0 - smoothstep(top - aa, top + aa, y);
      alpha *= tongue;
    }

    // light from the lamp behind the film
    vec2 lp = vNdc * vec2(0.62, 1.05);
    float lamp = exp(-dot(lp, lp) * 1.35);
    float depthShade = 1.0 - smoothstep(4.0, 46.0, vDepth) * 0.78;
    float light = mix((0.28 + 0.92 * lamp) * depthShade, 1.0, uLit);

    // film base: deep amber, slightly uneven, darker along the cut edges
    float density = 0.9 + 0.1 * vnoise(vec2(sx * 0.08, y * 0.35)) + 0.05 * (vnoise(vec2(sx * 1.7, y * 2.3)) - 0.5);
    vec3 col = vec3(0.3, 0.165, 0.075) * density;
    col *= mix(0.55, 1.0, smoothstep(0.0, 0.7, y) * smoothstep(0.0, 0.7, WIDTH - y));
    // halo of the perforation edges
    col *= mix(1.0, 0.72, smoothstep(0.35, 0.0, dHole));

    // the picture, 36 x 24 mm
    float dImg = sdRoundBox(vec2(lx - 19.0, y - 17.5), vec2(18.0, 12.0), 0.55);
    float inImg = 1.0 - smoothstep(-aa, aa, dImg);
    vec2 iuv = vec2((lx - 1.0) / 36.0, (y - 5.5) / 24.0);

    float cell = f < uFrames ? f : 1.0 + mod(f - uFrames, uCycle);
    float seed = hash12(vec2(f + 11.0, 7.13));
    float dev = (abs(f - uActive) < 0.5 ? uDevelop : 0.0);

    vec3 pic;
    if (f < 0.0 || f > uFogFrom) {
      // leader: fogged, nearly opaque
      pic = vec3(0.065, 0.038, 0.02) * (0.85 + 0.3 * vnoise(vec2(sx * 0.12, y * 0.2)));
    } else {
      // soft focus of an old lens: mip bias plus four offset taps
      float bias = mix(1.6, 0.4, dev);
      float o = mix(0.0032, 0.0012, dev);
      vec3 img = sampleCell(cell, iuv, bias) * 0.4
               + (sampleCell(cell, iuv + vec2(o, 0.0), bias) + sampleCell(cell, iuv - vec2(o, 0.0), bias)
               +  sampleCell(cell, iuv + vec2(0.0, o * 1.5), bias) + sampleCell(cell, iuv - vec2(0.0, o * 1.5), bias)) * 0.15;
      pic = oldPrint(img, dev, seed, iuv, f);
      if (abs(f - uPlayFrame) < 0.5 && uPlayMix > 0.001) {
        vec3 live = texture2D(tPlay, clamp(iuv, 0.0, 1.0) * uPlayCrop.xy + uPlayCrop.zw).rgb;
        vec3 clean = live * vec3(1.03, 0.995, 0.95) + vec3(0.012, 0.006, 0.0);
        pic = mix(pic, mix(oldPrint(live, dev, seed, iuv, f), clean, uPlayClear), uPlayMix);
      }
    }
    col = mix(col, pic, inImg);

    // edge printing between the perforations and the edge
    float row = f - uEdgeFirst;
    if (row >= 0.0 && row < uEdgeRows) {
      float band = -1.0;
      float t = 0.0;
      if (y > 0.28 && y < 1.82) { band = 1.0; t = (y - 0.28) / 1.54; }
      else if (y > 33.18 && y < 34.72) { band = 0.0; t = (y - 33.18) / 1.54; }
      if (band >= 0.0) {
        float v = 1.0 - (row + band * 0.5 + (1.0 - t) * 0.5) / uEdgeRows;
        float ink = texture2D(tEdge, vec2(lx / PITCH, v)).r;
        col = mix(col, vec3(0.96, 0.76, 0.46), ink * 0.75);
      }
    }

    col *= light;
    // a faint sheen across the gelatin
    col += vec3(0.18, 0.12, 0.06) * exp(-pow((vNdc.y - 0.12) * 2.6, 2.0)) * 0.12 * depthShade;

    col *= 1.0 - uDim;
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

export const compositeFrag = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tInspect;
  uniform float uInspect;
  uniform vec2 uRes;           // device pixels
  uniform float uPx;           // device pixels per css pixel
  uniform float uTime;
  uniform float uExposure;     // fade from black
  uniform float uBlur;         // 0..1 defocus of the whole picture
  uniform float uVel;          // horizontal motion, device pixels per frame
  uniform float uMotion;       // 0 with reduced motion
  uniform float uWear;         // how much flicker, weave and dust
  uniform float uLeak;
  uniform vec2 uLampC;         // centre of the strip in uv
  uniform sampler2D tAtlas;    // every frame's picture, for the collage behind the strip
  uniform vec2 uGrid;
  uniform vec3 uCells;         // which pictures the collage is cut from
  uniform float uSeed;         // the frame in front; places the cut-outs
  uniform float uCollage;      // 0..1
  uniform float uGlitch;       // 0..1, a short burst on every advance
  uniform vec2 uParallax;
  uniform float uSharp;        // half the width of the picture in front, in uv: in focus inside it
  uniform vec4 uQuiet;         // the caption's box in uv (x0, y0, x1, y1): the collage stays out of it
  varying vec2 vUv;

  ${common}

  float lumAt(float cell, vec2 iuv) {
    iuv = clamp(iuv, vec2(0.004), vec2(0.996));
    vec2 c = vec2(mod(cell, uGrid.x), floor(cell / uGrid.x));
    vec2 auv = vec2((c.x + iuv.x) / uGrid.x, 1.0 - (c.y + 1.0 - iuv.y) / uGrid.y);
    return dot(texture2D(tAtlas, auv, 1.5).rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  // Cut-outs of the pictures, as if photocopied and pasted behind the film:
  // a circle in hard black and white, a scan-lined panel laid over it in difference,
  // and a rust-tinted negative. Kept dark so the strip and the words stay in front.
  vec3 collage(vec2 uv, float aspect) {
    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - uLampC.y) + uParallax * 0.018;
    float h1 = hash12(vec2(uSeed, 1.37));
    float h2 = hash12(vec2(uSeed, 7.91));
    float h3 = hash12(vec2(uSeed, 4.13));
    float t = uTime * uMotion;
    float px = 1.4 * uPx / uRes.y;
    float paper = vnoise(gl_FragCoord.xy / (2.2 * uPx)) - 0.5;

    vec3 col = vec3(0.0);

    // the circle
    vec2 cc = vec2((h1 - 0.5) * aspect * 0.5, (h2 - 0.5) * 0.18) + 0.012 * vec2(sin(t * 0.13), cos(t * 0.1));
    float rad = 0.36 + 0.1 * h3;
    float dc = length(p - cc) - rad;
    float mc = 1.0 - smoothstep(-px, px, dc);
    vec2 ciuv = (p - cc) / (rad * 2.2) + 0.5 + vec2(h2 - 0.5, h1 - 0.5) * 0.15;
    float xerox = smoothstep(0.4, 0.6, lumAt(uCells.x, ciuv) + paper * 0.4);
    col = mix(col, mix(vec3(0.04, 0.03, 0.022), vec3(0.3, 0.265, 0.215), xerox), mc);
    // colour fringes where the cut edge was misregistered
    float e = (2.0 + 5.0 * uGlitch) * uPx / uRes.y;
    float mr = 1.0 - smoothstep(-px, px, length(p + vec2(e, 0.0) - cc) - rad);
    float mb = 1.0 - smoothstep(-px, px, length(p - vec2(e, 0.0) - cc) - rad);
    col += vec3(0.2, 0.06, 0.03) * max(mr - mc, 0.0) + vec3(0.03, 0.07, 0.16) * max(mb - mc, 0.0);

    // the scan-lined panel, above the strip, in difference
    vec2 ra = vec2(-aspect * 0.2 + (h1 - 0.5) * 0.24 + 0.01 * sin(t * 0.08), 0.31 + 0.04 * h2);
    vec2 rs = vec2(0.24 + 0.1 * h3, 0.11 + 0.04 * h1);
    float ma = 1.0 - smoothstep(-px, px, sdRoundBox(p - ra, rs, 0.0));
    vec2 aiuv = (p - ra) / (rs * 2.0) * vec2(0.8, 0.7) + 0.5 + vec2(h3 - 0.5, 0.15) * 0.2;
    float lines = 0.5 + 0.5 * sin(gl_FragCoord.y / uPx * 1.9);
    vec3 panel = vec3(0.24, 0.215, 0.18) * lumAt(uCells.y, aiuv) * (0.35 + 0.65 * lines);
    col = mix(col, abs(panel - col), ma);

    // the negative, below the strip
    vec2 rb = vec2(aspect * 0.22 + (h2 - 0.5) * 0.22, -0.335 - 0.03 * h3);
    vec2 rbs = vec2(0.2 + 0.1 * h1, 0.085 + 0.04 * h2);
    float mbx = 1.0 - smoothstep(-px, px, sdRoundBox(p - rb, rbs, 0.0));
    vec2 biuv = (p - rb) / (rbs * 2.0) * vec2(0.7, 0.6) + 0.5;
    float neg = 1.0 - smoothstep(0.35, 0.65, lumAt(uCells.z, biuv) + paper * 0.3);
    col = mix(col, vec3(0.2, 0.11, 0.055) * (0.25 + 0.75 * neg), mbx * 0.9);

    // the copier's toner: specks
    col += step(0.995, hash12(floor(gl_FragCoord.xy / (2.0 * uPx)) + uSeed)) * 0.06 * max(mc, ma);
    // keep the words readable: the collage sinks away behind the caption
    vec2 qd = max(max(uQuiet.xy - uv, uv - uQuiet.zw), 0.0) * vec2(aspect, 1.0);
    float quiet = 1.0 - smoothstep(0.0, 0.09, length(qd));
    return col * uCollage * (1.0 - 0.82 * quiet);
  }

  void main() {
    float tick = floor(uTime * 18.0) * uMotion; // the projector shows a fresh frame 18 times a second
    float aspect = uRes.x / uRes.y;

    // gate weave: the whole picture wanders by a pixel or two
    vec2 weave = (vec2(vnoise(vec2(tick * 0.41, 1.7)), vnoise(vec2(5.3, tick * 0.33))) - 0.5) * vec2(1.2, 2.2) * uPx * uWear;
    vec2 uv = vUv + weave / uRes;

    // glitch: horizontal slices jump sideways for a moment as the film is pulled
    float gt = floor(uTime * 24.0);
    float band = floor(vUv.y * 40.0 + hash12(vec2(gt, 0.7)) * 3.0);
    float hit = step(1.0 - 0.3 * uGlitch, hash12(vec2(band, gt)));
    float shift = hit * (hash12(vec2(band * 1.7, gt + 3.0)) - 0.5) * 0.085 * uGlitch;
    uv.x += shift;

    // depth of field (edges of the drum fall out of focus) plus motion along the strip
    float edge = smoothstep(uSharp + 0.02, uSharp + 0.32, abs(vUv.x - 0.5));
    float r = (uBlur * 26.0 + edge * 4.5 + 0.7) * uPx;
    float rot = hash12(gl_FragCoord.xy) * 6.2831;
    // fewer taps where the picture is nearly sharp: most of the screen, most of the time
    int taps = uInspect > 0.01 ? 28 : ((r < 2.2 * uPx && abs(uVel) < 3.0 * uPx) ? 5 : 16);
    float nt = float(taps);
    vec4 s = vec4(0.0);
    for (int i = 0; i < 28; i++) {
      if (i >= taps) break;
      float fi = float(i);
      float a = fi * 2.39996 + rot;
      vec2 o = vec2(cos(a), sin(a)) * sqrt((fi + 0.5) / nt) * r;
      o.x += uVel * ((fi + 0.5) / nt - 0.5);
      s += texture2D(tScene, uv + o / uRes);
    }
    s /= nt;
    // the colour records slip apart while it jumps
    float split = (2.0 + 9.0 * uGlitch) * uPx * step(0.01, uGlitch) / uRes.x;
    s.r = mix(s.r, texture2D(tScene, uv + vec2(split, 0.0)).r, min(1.0, uGlitch * 1.6));
    s.b = mix(s.b, texture2D(tScene, uv - vec2(split, 0.0)).b, min(1.0, uGlitch * 1.6));

    // halation: bright areas bleed red into their surroundings
    float glow = 0.0;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 1.5708 + rot * 0.25;
      glow += dot(texture2D(tScene, uv + vec2(cos(a), sin(a)) * 11.0 * uPx / uRes).rgb, vec3(0.3, 0.55, 0.15));
    }
    glow *= 0.25;

    // the lamp behind the film
    vec2 p = (vUv - uLampC) * vec2(aspect, 1.0);
    float lamp = exp(-dot(p * vec2(0.6, 1.55), p * vec2(0.6, 1.55)) * 2.4);
    vec3 bg = vec3(0.028, 0.02, 0.014) + vec3(0.21, 0.135, 0.065) * lamp; // a tungsten lamp: warm, yellow-amber
    // the collage only shows where the film doesn't cover it
    if (s.a < 0.995) bg += collage(uv, aspect);
    vec3 col = s.rgb + bg * (1.0 - s.a);
    col += vec3(0.9, 0.55, 0.22) * max(glow - 0.28, 0.0) * 0.5;

    // light leak while the roll comes in
    vec2 lq = (vUv - vec2(1.04 - (1.0 - uLeak) * 0.12, 0.62)) * vec2(aspect * 0.55, 1.0);
    col += vec3(0.75, 0.42, 0.14) * exp(-dot(lq, lq) * 3.0) * uLeak;

    // a slice that jumped catches the light; scan lines show through while it settles
    col += hit * step(0.8, hash12(vec2(band, gt + 9.0))) * 0.07 * uGlitch;
    col *= 1.0 - 0.14 * uGlitch * (0.5 + 0.5 * sin(gl_FragCoord.y / uPx * 2.1));

    // flicker of the lamp
    col *= 1.0 + (vnoise(vec2(tick * 0.83, 3.1)) - 0.5) * 0.07 * uWear * uMotion;

    // dust on the film: dark specks, a different set every frame
    vec2 cellSize = vec2(uRes.y / 9.0);
    vec2 cid = floor(gl_FragCoord.xy / cellSize);
    float pick = hash12(cid + tick * 17.31);
    if (pick > 0.986) {
      vec2 c = (cid + 0.2 + 0.6 * vec2(hash12(cid + tick), hash12(cid - tick))) * cellSize;
      float rad = (0.7 + 1.9 * hash12(cid * 1.7 + tick)) * uPx;
      float d = length(gl_FragCoord.xy - c);
      col *= 1.0 - (1.0 - smoothstep(rad * 0.4, rad, d)) * 0.55 * uWear;
    }
    // a thin scratch that runs for a few frames now and then
    float sTick = floor(tick / 5.0);
    if (hash12(vec2(sTick, 4.2)) > 0.72) {
      float sxp = (0.1 + 0.8 * hash12(vec2(sTick, 8.9))) * uRes.x + (hash12(vec2(tick, 2.0)) - 0.5) * 3.0 * uPx;
      float line = 1.0 - smoothstep(0.0, 1.0 * uPx, abs(gl_FragCoord.x - sxp));
      line *= 0.5 + 0.5 * vnoise(vec2(gl_FragCoord.y / (40.0 * uPx), sTick));
      col += vec3(0.14, 0.13, 0.12) * line * uWear;
    }

    // grain, strongest in the mid-tones, refreshed with each projected frame
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float g = vnoise(gl_FragCoord.xy / (1.35 * uPx) + vec2(tick * 37.1, tick * 11.7)) - 0.5;
    g += (hash12(gl_FragCoord.xy + tick * 3.1) - 0.5) * 0.5;
    col += g * (0.035 + 0.11 * lum * (1.0 - lum)) * 1.15;

    // vignette of the projection
    vec2 vq = (vUv - 0.5) * vec2(aspect * 0.78, 1.0);
    float vig = mix(0.22, 1.0, smoothstep(1.05, 0.2, length(vq)));
    col *= vig;
    col *= mix(1.0, 0.48, uInspect);

    if (uInspect > 0.001) {
      vec2 iuv = mix(uv, vUv, uInspect);
      vec4 insp = texture2D(tInspect, iuv);
      float sh = 0.0;
      vec2 sOff = vec2(0.0, -14.0 * uInspect) * uPx / uRes;
      float sr = 18.0 * uInspect * uPx;
      for (int j = 0; j < 4; j++) {
        float a = float(j) * 1.5708 + 0.7854;
        sh += texture2D(tInspect, iuv + sOff + vec2(cos(a), sin(a)) * sr / uRes).a;
      }
      sh *= 0.25;
      col *= 1.0 - sh * 0.45 * uInspect * (1.0 - insp.a);
      float inspVig = mix(vig, mix(0.92, 1.0, smoothstep(1.18, 0.3, length(vq))), uInspect);
      vec3 inspCol = insp.rgb * inspVig + vec3(g * 0.022 * insp.a);
      col = col * (1.0 - insp.a) + inspCol;
    }

    col = max(col, 0.0) * uExposure;
    gl_FragColor = vec4(col, 1.0);
  }
`;
