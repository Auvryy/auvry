// Unified monochrome 35mm darkroom GLSL pipeline:
// - stripFrag: single shared shader for BOTH canister emerging film AND the running film roll
// - worldFrag: tall continuous monochrome darkroom wall with interactive counter-shifting optical circles
//              and aspect-locked fused Hero typography
// - compositeFrag: 24fps multi-octave silver-halide grain, gate weave, and cool-silver halation

const glslCommon = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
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
  varying vec2 vFilm;
  void main() {
    vFilm = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const stripFrag = /* glsl */ `
  uniform sampler2D tAtlas;
  uniform vec2 uGrid;        // 4, 3
  uniform sampler2D tEdge;
  uniform float uEdgeRows;
  uniform float uEdgeFirst;
  uniform float uOffset;     // frame centered at vFilm.x = 0
  uniform float uFrames;     // 11 (0 = Hero, 1..10 = frame-10..frame-01)
  uniform float uFogFrom;    // frames >= uFogFrom render as fogged leader
  uniform vec3 uLeader;      // x = clipStart, y = totalLength, z = 1 enables tongue/clip
  uniform float uLit;        // 0 = film strip gate lit, 1 = canister ambient lit
  uniform float uTime;
  varying vec2 vFilm;

  ${glslCommon}

  const float PITCH = 46.0;
  const float FILM_H = 35.0;
  const float PIC_W = 42.67;
  const float PIC_H = 24.0;

  vec3 sampleCell(float cell, vec2 iuv) {
    vec2 clamped = clamp(iuv, vec2(0.002), vec2(0.998));
    vec2 c = vec2(mod(cell, uGrid.x), floor(cell / uGrid.x));
    vec2 auv = vec2((c.x + clamped.x) / uGrid.x, 1.0 - (c.y + 1.0 - clamped.y) / uGrid.y);
    return texture2D(tAtlas, auv).rgb;
  }

  void main() {
    float y = vFilm.y;
    float maxY = FILM_H;

    if (uLeader.z > 0.5) {
      if (vFilm.x < uLeader.x) discard;
      float tipDist = uLeader.y - vFilm.x;
      float tongue = smoothstep(52.0, 2.0, tipDist);
      maxY = mix(FILM_H, FILM_H * 0.56, tongue * tongue);
      if (y > maxY) discard;
    }

    float sx = vFilm.x + uOffset * PITCH + PITCH * 0.5;
    float f = floor(sx / PITCH);
    float lx = sx - f * PITCH;
    float aa = max(fwidth(sx), 0.03);

    // 8 rounded sprocket perforations per 46mm pitch on top & bottom rails
    float holePitch = PITCH / 8.0;
    float px = mod(lx, holePitch) - holePitch * 0.5;
    float dTop = sdRoundBox(vec2(px, y - (FILM_H - 2.9)), vec2(1.48, 0.96), 0.42);
    float dBot = sdRoundBox(vec2(px, y - 2.9), vec2(1.48, 0.96), 0.42);
    float holeAlpha = smoothstep(-aa, aa, min(dTop, dBot));

    // Matte dark monochrome acetate base (strictly zero orange)
    float grain = vnoise(vec2(sx * 0.45, y * 0.95));
    float sheen = exp(-pow((y - FILM_H * 0.5) / 14.5, 2.0)) * mix(0.035, 0.068, uLit);
    vec3 acetate = vec3(0.048, 0.050, 0.056) + sheen * vec3(0.88, 0.90, 0.92) + (grain - 0.5) * 0.022;

    // Subtle monochrome edge markings ("AUVRY 400" & frame numbers) along sprocket rails
    float row = clamp(f - uEdgeFirst, 0.0, uEdgeRows - 1.0);
    float inTopEdge = step(FILM_H - 5.1, y) * step(y, FILM_H - 3.9);
    float inBotEdge = step(3.9, y) * step(y, 5.1);
    if (inTopEdge > 0.5 && y <= maxY - 0.6) {
      float ev = 1.0 - (row + 0.5 * (1.0 - (y - (FILM_H - 5.1)) / 1.2)) / uEdgeRows;
      float ink = texture2D(tEdge, vec2(lx / PITCH, ev)).r;
      acetate = mix(acetate, vec3(0.68, 0.69, 0.71), ink * 0.52);
    } else if (inBotEdge > 0.5) {
      float ev = 1.0 - (row + 0.5 + 0.5 * (1.0 - (y - 3.9) / 1.2)) / uEdgeRows;
      float ink = texture2D(tEdge, vec2(lx / PITCH, ev)).r;
      acetate = mix(acetate, vec3(0.68, 0.69, 0.71), ink * 0.52);
    }

    // Picture window (16:9 centered inside 35mm rails)
    float marginX = (PITCH - PIC_W) * 0.5;
    float marginY = (FILM_H - PIC_H) * 0.5;
    bool inPic =
      lx >= marginX &&
      lx <= PITCH - marginX &&
      y >= marginY &&
      y <= FILM_H - marginY &&
      f >= 0.0 &&
      f < min(uFrames, uFogFrom);

    vec3 col = acetate;
    float alpha = 0.99 * holeAlpha;

    if (inPic) {
      vec2 iuv = vec2((lx - marginX) / PIC_W, (y - marginY) / PIC_H);
      vec3 img = sampleCell(f, iuv);
      float lum = dot(img, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), img, 0.05);
      col = max(col, vec3(0.036, 0.037, 0.044));
      alpha = 1.0;
    } else if (f >= uFogFrom || f < 0.0) {
      float leaderPulse = 0.5 + 0.5 * sin(sx * 0.04 - uTime * 1.4);
      col += leaderPulse * 0.008 * vec3(0.9, 0.91, 0.93);
    }

    if (uLeader.z > 0.5) {
      col *= mix(0.45, 1.0, smoothstep(0.0, 9.0, vFilm.x - uLeader.x));
    }

    if (alpha < 0.02) discard;
    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

export const worldVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const worldFrag = /* glsl */ `
  uniform sampler2D tWorld;
  uniform sampler2D tTitlePlate;
  uniform vec4 uTitleRect;
  uniform float uTitleReveal;
  uniform vec2 uPointer;      // smoothed NDC [-1, 1] (zero under reducedMotion)
  uniform float uWorldAspect; // WORLD_WIDTH / worldH
  uniform float uTime;
  uniform vec2 uHeroCenter;   // wpHero world UV
  uniform vec2 uHeroSpan;     // visible width/height fraction in world UV
  varying vec2 vUv;

  ${glslCommon}

  // Soft isotropic darkroom optical pair: matte charcoal eclipse disc + counter-shifting silver halo
  void applyEclipsePair(
    inout vec3 mono,
    vec2 uv,
    vec2 darkCenter,
    float darkRadius,
    float darkStrength,
    vec2 lightCenter,
    float lightRadius,
    float lightStrength,
    float ringStrength,
    vec2 shiftScale
  ) {
    vec2 asp = vec2(uWorldAspect, 1.0);

    // Matte charcoal eclipse disc shifting gently WITH the pointer
    vec2 dPos = (uv - (darkCenter + uPointer * shiftScale)) * asp;
    float dDist = length(dPos);
    float dMask = 1.0 - smoothstep(darkRadius * 0.92, darkRadius * 1.03, dDist);
    vec3 charcoalEclipse = vec3(0.036, 0.037, 0.044);
    mono = mix(mono, charcoalEclipse, dMask * darkStrength);

    // Whisper-thin silver aperture ring around the dark disc
    float rBand = exp(-pow((dDist - darkRadius * 1.005) / max(darkRadius * 0.012, 0.0012), 2.0));
    mono += vec3(0.76, 0.78, 0.82) * rBand * ringStrength;

    // Luminous misty silver-white disc counter-shifting OPPOSITE the pointer
    vec2 lPos = (uv - (lightCenter - uPointer * shiftScale * 1.25)) * asp;
    float lDist = length(lPos);
    float lMask = 1.0 - smoothstep(lightRadius * 0.84, lightRadius * 1.05, lDist);
    float lSoft = exp(-pow(lDist / max(lightRadius * 1.15, 0.01), 2.0));
    vec3 silverMist = vec3(0.68, 0.70, 0.74);
    // Lift subtly where discs overlap for an authentic darkroom photogram feel
    mono = mix(mono, max(mono, silverMist * 0.34), lMask * lightStrength);
    mono += vec3(0.74, 0.76, 0.80) * lSoft * (lightStrength * 0.16);
    float lRim = exp(-pow((lDist - lightRadius * 0.97) / max(lightRadius * 0.014, 0.0012), 2.0));
    mono += vec3(0.84, 0.85, 0.88) * lRim * (ringStrength * 0.75);
  }

  void main() {
    vec3 base = texture2D(tWorld, clamp(vUv, 0.001, 0.999)).rgb;

    // Strictly neutral monochrome darkroom floor (never pure black, zero warm orange)
    float baseLum = dot(base, vec3(0.2126, 0.7152, 0.0722));
    vec3 mono = mix(vec3(baseLum), base, 0.05);
    mono = max(mono, vec3(0.036, 0.037, 0.044));

    // Shared fine emulsion grain so optical circles feel physically printed inside the paper
    float paperNoise = vnoise(vUv * vec2(780.0, 1750.0)) - 0.5;
    float breath = sin(uTime * 0.35) * 0.002;

    // 1) Hero eclipse pair (exact rest geometry mirrored in stripAtlas Cell 0 for zero-pop handoff)
    float heroUnit = min(uHeroSpan.y, uHeroSpan.x * uWorldAspect);
    vec2 hDarkC = uHeroCenter + vec2(-0.075 * uHeroSpan.x, 0.02 * uHeroSpan.y);
    vec2 hLightC = uHeroCenter + vec2(-0.24 * uHeroSpan.x, -0.19 * uHeroSpan.y);
    applyEclipsePair(
      mono,
      vUv,
      hDarkC,
      heroUnit * (0.43 + breath),
      0.56,
      hLightC,
      heroUnit * 0.31,
      0.34,
      0.11,
      vec2(0.038, 0.020)
    );

    // 2) About band subtle optical pair (offset right/lower)
    applyEclipsePair(
      mono,
      vUv,
      vec2(0.76, 0.65),
      0.095,
      0.36,
      vec2(0.24, 0.58),
      0.072,
      0.22,
      0.075,
      vec2(0.032, 0.016)
    );

    // 3) Projects band subtle optical pair (framing the film strips calmly)
    applyEclipsePair(
      mono,
      vUv,
      vec2(0.22, 0.39),
      0.115,
      0.34,
      vec2(0.80, 0.31),
      0.088,
      0.20,
      0.070,
      vec2(0.034, 0.017)
    );

    // 4) Contact band quiet optical pair
    applyEclipsePair(
      mono,
      vUv,
      vec2(0.74, 0.13),
      0.105,
      0.36,
      vec2(0.26, 0.09),
      0.078,
      0.22,
      0.075,
      vec2(0.032, 0.016)
    );

    mono += paperNoise * 0.014;

    // Integrate "Andy Sarne" directly into the photographic emulsion & paper tooth
    if (
      vUv.x >= uTitleRect.x &&
      vUv.x <= uTitleRect.z &&
      vUv.y >= uTitleRect.y &&
      vUv.y <= uTitleRect.w
    ) {
      vec2 tuv = (vUv - uTitleRect.xy) / max(uTitleRect.zw - uTitleRect.xy, vec2(0.0001));
      vec4 plate = texture2D(tTitlePlate, tuv);

      float tooth = vnoise(vUv * vec2(1100.0, 2400.0));
      float clump = vnoise(vUv * vec2(320.0, 720.0) + 2.7);
      float paperTexture = mix(0.88, 1.05, tooth * 0.6 + clump * 0.4);

      vec2 px = vec2(0.0024, 0.0052);
      float halo = (
        texture2D(tTitlePlate, tuv + vec2(px.x, 0.0)).a +
        texture2D(tTitlePlate, tuv - vec2(px.x, 0.0)).a +
        texture2D(tTitlePlate, tuv + vec2(0.0, px.y)).a +
        texture2D(tTitlePlate, tuv - vec2(0.0, px.y)).a
      ) * 0.25;

      float reveal = clamp(uTitleReveal, 0.0, 1.0);
      mono *= 1.0 - halo * 0.14 * reveal;
      mono += vec3(0.88, 0.89, 0.90) * halo * 0.05 * reveal;

      float inkStrength = plate.a * reveal * mix(0.90, 0.99, smoothstep(0.03, 0.35, 1.0 - baseLum));
      vec3 exposedSilver = plate.rgb * paperTexture;
      vec3 screened = 1.0 - (1.0 - mono) * (1.0 - exposedSilver * 0.90);
      mono = mix(mono, mix(exposedSilver, screened, 0.22), inkStrength);
    }

    gl_FragColor = vec4(max(mono, vec3(0.036, 0.037, 0.044)), 1.0);
  }
`;

export const compositeFrag = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uRes;
  uniform float uPx;
  uniform float uTime;
  uniform float uExposure;
  uniform float uMotion;
  uniform float uMode;       // 0 = canister / thread, 1 = running reel, 2 = live continuous canvas
  uniform vec2 uVelVec;
  uniform vec2 uLampC;
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    float aspect = uRes.x / max(uRes.y, 1.0);
    float tick = floor(uTime * 24.0);

    // Ultra-subtle organic 24fps film gate weave (±0.22px, zero dizziness)
    vec2 weave = vec2(
      vnoise(vec2(tick * 0.37, 1.3)) - 0.5,
      vnoise(vec2(tick * 0.41, 7.9)) - 0.5
    ) * (0.44 * uPx / max(uRes, vec2(1.0))) * uMotion;

    vec2 uv = clamp(vUv + weave, vec2(0.001), vec2(0.999));

    float velMag = length(uVelVec);
    vec4 s = vec4(0.0);
    if (velMag > 0.006 && uMotion > 0.5) {
      vec2 stepUv = uVelVec;
      const int TAPS = 7;
      for (int i = 0; i < TAPS; i++) {
        float t = (float(i) / float(TAPS - 1)) - 0.5;
        s += texture2D(tScene, clamp(uv + stepUv * t, 0.001, 0.999));
      }
      s /= float(TAPS);
    } else {
      s = texture2D(tScene, uv);
    }

    // Neutral darkroom charcoal backdrop (zero orange)
    vec3 bg = vec3(0.036, 0.037, 0.044);
    if (uMode < 1.5) {
      vec2 p = (vUv - uLampC) * vec2(aspect, 1.0);
      float lamp = exp(-dot(p * vec2(0.76, 1.25), p * vec2(0.76, 1.25)) * 2.25);
      float wideHalo = exp(-dot(p * vec2(0.42, 0.68), p * vec2(0.42, 0.68)) * 1.3);
      bg += vec3(0.095, 0.098, 0.106) * lamp;
      bg += vec3(0.032, 0.033, 0.038) * wideHalo;
    }

    vec3 col = s.rgb + bg * (1.0 - s.a);

    // Subtle neutral optical highlight halation
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    if (lum > 0.66) {
      vec2 hOff = (4.5 * uPx) / max(uRes, vec2(1.0));
      float hSum = (
        dot(texture2D(tScene, clamp(uv + vec2(hOff.x, 0.0), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv - vec2(hOff.x, 0.0), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv + vec2(0.0, hOff.y), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv - vec2(0.0, hOff.y), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722))
      ) * 0.25;
      col += vec3(0.90, 0.91, 0.93) * max(hSum - 0.64, 0.0) * 0.14;
    }

    // Gentle analog matte charcoal toe & rolloff
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 film = mix(vec3(l), col, 0.10);
    film = film / (film + 0.085) * 0.94 + 0.022;
    col = mix(col, film, 0.14);

    // Living 24fps 2-octave silver-halide emulsion grain
    float gFine = hash12(gl_FragCoord.xy + vec2(tick * 19.37, tick * 43.11)) - 0.5;
    float gMid = vnoise(gl_FragCoord.xy / max(1.3 * uPx, 1.0) + vec2(tick * 31.7, tick * 13.3)) - 0.5;
    float gCoarse = vnoise(gl_FragCoord.xy / max(2.8 * uPx, 1.0) + vec2(tick * 11.9, tick * 27.1)) - 0.5;
    float organicGrain = gFine * 0.44 + gMid * 0.36 + gCoarse * 0.20;
    float grainWeight = mix(0.84, 0.48, smoothstep(0.55, 0.95, lum));
    float grainAmp = mix(0.062, 0.080, step(0.5, uMode));
    col += organicGrain * grainAmp * grainWeight;

    // Rare subtle darkroom dust speck
    if (uMotion > 0.5) {
      vec2 cellSize = vec2(max(uRes.y / 6.5, 64.0));
      vec2 cid = floor(gl_FragCoord.xy / cellSize);
      if (hash12(cid + tick * 17.3) > 0.995) {
        vec2 c = (cid + 0.2 + 0.6 * vec2(hash12(cid + tick), hash12(cid - tick))) * cellSize;
        float rad = (0.65 + 1.1 * hash12(cid * 1.7 + tick)) * uPx;
        float d = length(gl_FragCoord.xy - c);
        col *= 1.0 - (1.0 - smoothstep(rad * 0.3, rad, d)) * 0.30;
      }
      col *= 1.0 + (vnoise(vec2(tick * 0.58, 2.3)) - 0.5) * 0.032;
    }

    // Soft darkroom vignette (identical between uMode=1 and uMode=2 for zero-pop transition)
    vec2 vq = (vUv - 0.5) * vec2(aspect * 0.78, 1.0);
    float vig = mix(uMode < 0.5 ? 0.52 : 0.82, 1.0, smoothstep(1.08, 0.24, length(vq)));
    col *= vig;

    col = max(col * uExposure, vec3(0.036, 0.037, 0.044) * step(0.01, uExposure));
    gl_FragColor = vec4(col, 1.0);
  }
`;
