// Unified monochrome + radial click-to-color 35mm darkroom GLSL pipeline:
// - stripFrag: canister emerging film & running film roll (samples live GPU Hero texture for Cell 0)
// - worldFrag: clean darkroom emulsion base with radial expanding color-mode wave
// - layerFrag: 11 separated photographic darkroom depth layers, each with its own refined analog color grade
// - titlePlateFrag: fused Hero typography ("Andy Sarne") warming gently in color mode
// - compositeFrag: 24fps silver-halide grain, gate weave, subtle wavefront ring, and color/mono film curve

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

  // Compute smooth radial color-mode factor (0 = pure monochrome, 1 = refined analog color)
  float radialColorFactor(vec2 fragCoord, vec2 res, vec2 origin, float radius, float fromVal, float toVal) {
    vec2 suv = fragCoord / max(res, vec2(1.0));
    float asp = res.x / max(res.y, 1.0);
    float d = length((suv - origin) * vec2(asp, 1.0));
    float inside = 1.0 - smoothstep(radius - 0.065, radius + 0.018, d);
    return mix(fromVal, toVal, inside);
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
  uniform sampler2D tHeroFrame;
  uniform float uUseHeroTex;
  uniform vec2 uGrid;
  uniform sampler2D tEdge;
  uniform float uEdgeRows;
  uniform float uEdgeFirst;
  uniform float uOffset;
  uniform float uFrames;
  uniform float uFogFrom;
  uniform vec3 uLeader;
  uniform float uLit;
  uniform float uTime;
  uniform float uColorOn;
  varying vec2 vFilm;

  ${glslCommon}

  const float PITCH = 46.0;
  const float FILM_H = 35.0;
  const float PIC_W = 42.67;
  const float PIC_H = 24.0;

  vec3 sampleCell(float cell, vec2 iuv) {
    vec2 clamped = clamp(iuv, vec2(0.001), vec2(0.999));
    if (cell < 0.5 && uUseHeroTex > 0.5) {
      return texture2D(tHeroFrame, clamped).rgb;
    }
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

    float holePitch = PITCH / 8.0;
    float px = mod(lx, holePitch) - holePitch * 0.5;
    float dTop = sdRoundBox(vec2(px, y - (FILM_H - 2.9)), vec2(1.48, 0.96), 0.42);
    float dBot = sdRoundBox(vec2(px, y - 2.9), vec2(1.48, 0.96), 0.42);
    float holeAlpha = smoothstep(-aa, aa, min(dTop, dBot));

    float grain = vnoise(vec2(sx * 0.45, y * 0.95));
    float sheen = exp(-pow((y - FILM_H * 0.5) / 14.5, 2.0)) * mix(0.035, 0.068, uLit);
    vec3 acetateBase = mix(vec3(0.048, 0.050, 0.056), vec3(0.044, 0.056, 0.090), uColorOn);
    vec3 sheenCol = mix(vec3(0.88, 0.90, 0.92), vec3(0.76, 0.86, 1.0), uColorOn);
    vec3 acetate = acetateBase + sheen * sheenCol + (grain - 0.5) * 0.022;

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
      if (f < 0.5 && uUseHeroTex > 0.5) {
        col = img;
      } else {
        float lum = dot(img, vec3(0.2126, 0.7152, 0.0722));
        vec3 monoFrame = mix(vec3(lum), img, 0.05);
        if (uColorOn > 0.5) {
          // Curated lively twilight color grade per frame (sapphire, teal-botanical, violet, rose-indigo, cyan — zero orange!)
          float slot = mod(floor(f + 0.5), 5.0);
          vec3 sh = vec3(0.050, 0.072, 0.138);
          vec3 md = vec3(0.24, 0.44, 0.76);
          vec3 hi = vec3(0.88, 0.94, 1.00);
          if (slot > 0.5 && slot < 1.5) {
            sh = vec3(0.045, 0.088, 0.118); md = vec3(0.20, 0.58, 0.54); hi = vec3(0.82, 0.97, 0.94);
          } else if (slot >= 1.5 && slot < 2.5) {
            sh = vec3(0.075, 0.058, 0.145); md = vec3(0.46, 0.38, 0.76); hi = vec3(0.92, 0.89, 1.00);
          } else if (slot >= 2.5 && slot < 3.5) {
            sh = vec3(0.092, 0.050, 0.105); md = vec3(0.66, 0.30, 0.52); hi = vec3(0.98, 0.84, 0.92);
          } else if (slot >= 3.5) {
            sh = vec3(0.048, 0.076, 0.142); md = vec3(0.24, 0.54, 0.80); hi = vec3(0.84, 0.95, 1.00);
          }
          vec3 cFrame = mix(sh, md, smoothstep(0.08, 0.54, lum));
          cFrame = mix(cFrame, hi, smoothstep(0.54, 0.94, lum));
          col = mix(monoFrame, cFrame, 0.84);
          col = max(col, vec3(0.044, 0.058, 0.104));
        } else {
          col = max(monoFrame, vec3(0.036, 0.037, 0.044));
        }
      }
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

/** Clean darkroom emulsion paper base: pure charcoal mono <-> rich twilight editorial color */
export const worldFrag = /* glsl */ `
  uniform sampler2D tWorld;
  uniform vec2 uTile;
  uniform vec2 uRes;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    vec2 wuv = vUv * uTile;
    vec3 base = texture2D(tWorld, wuv).rgb;
    float lum = dot(base, vec3(0.2126, 0.7152, 0.0722));
    vec3 mono = mix(vec3(lum), base, 0.05);
    float tooth = vnoise(wuv * vec2(1200.0, 1080.0)) - 0.5;
    mono = max(mono + tooth * 0.012, vec3(0.036, 0.037, 0.044));

    // Clean deep twilight navy-slate base in Color Mode (ZERO green, ZERO orange!)
    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    if (cf > 0.001) {
      float drift = vnoise(wuv * 2.2);
      vec3 shadowTint = mix(vec3(0.052, 0.068, 0.118), vec3(0.072, 0.084, 0.142), drift);
      vec3 midTint = mix(vec3(0.115, 0.148, 0.235), vec3(0.165, 0.155, 0.255), smoothstep(0.32, 0.72, drift));
      vec3 hiTint = vec3(0.76, 0.84, 0.96);
      vec3 graded = mix(shadowTint, midTint, smoothstep(0.04, 0.24, lum));
      graded = mix(graded, hiTint * (0.58 + lum * 0.58), smoothstep(0.24, 0.78, lum));
      graded += tooth * 0.014;
      mono = mix(mono, graded, cf);
    }

    gl_FragColor = vec4(mono, 1.0);
  }
`;

/** Real photographic darkroom depth layer with living organic ASCII-magic glyph pockets */
export const layerFrag = /* glsl */ `
  uniform sampler2D tLayer;
  uniform sampler2D tAscii;
  uniform float uAsciiCount;
  uniform float uOpacity;
  uniform float uBoost;
  uniform vec3 uShadowColor;
  uniform vec3 uMidColor;
  uniform vec3 uHighlightColor;
  uniform vec2 uRes;
  uniform float uPx;
  uniform float uTime;
  uniform float uMotion;
  uniform vec2 uPointerUv;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    vec4 tex = texture2D(tLayer, vUv);
    float a = tex.a * uOpacity;
    if (a < 0.004) discard;

    float lum = dot(tex.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 mono = mix(vec3(lum), tex.rgb, 0.04) * uBoost;
    float tooth = vnoise(vUv * 420.0) - 0.5;
    mono = max(mono + tooth * 0.014, vec3(0.036, 0.037, 0.044));

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    if (cf > 0.001) {
      vec3 cCol = mix(uShadowColor, uMidColor, smoothstep(0.06, 0.52, lum));
      cCol = mix(cCol, uHighlightColor, smoothstep(0.50, 0.92, lum));
      cCol = cCol * mix(0.88, 1.12, lum) * uBoost + tooth * 0.014;
      mono = mix(mono, max(cCol, vec3(0.042, 0.050, 0.082)), cf);
      a = mix(a, min(1.0, a * 1.18), cf);
    }

    // Living ASCII-magic pockets: real element stays smoothly intact (zero boxy tiles!)
    // while organic drifting clouds & cursor aura shimmer with changing monospaced ASCII glyphs
    if (uMotion > 0.5 && tex.a > 0.14) {
      float cellPx = 10.5 * max(uPx, 1.0);
      vec2 gridCoord = gl_FragCoord.xy / cellPx;
      vec2 cellId = floor(gridCoord);
      vec2 cellUv = fract(gridCoord);
      vec2 suv = gl_FragCoord.xy / max(uRes, vec2(1.0));
      float asp = uRes.x / max(uRes.y, 1.0);

      // Smooth continuous organic field (no blocky cell-quantized edges!) + soft cursor aura
      float driftField = vnoise(gridCoord * 0.105 + vec2(uTime * 0.20, -uTime * 0.15)) * 0.65
                       + vnoise(gridCoord * 0.24 - vec2(uTime * 0.13, uTime * 0.18)) * 0.35;
      float pDist = length((suv - uPointerUv) * vec2(asp, 1.0));
      float cursorBoost = exp(-pDist * pDist * 14.0) * 0.44;
      float patchMask = smoothstep(0.51, 0.70, driftField + cursorBoost);

      if (patchMask > 0.01) {
        // Stepped 7fps organic character cycling per cell
        float tick = floor(uTime * 7.0 + hash12(cellId) * 6.0);
        float jitter = (hash12(cellId + vec2(tick * 13.7, tick * 29.3)) - 0.5) * 4.8;
        float glyphIdx = clamp(floor(lum * (uAsciiCount - 1.0) + jitter), 1.0, uAsciiCount - 1.0);
        vec2 auv = vec2((glyphIdx + clamp(cellUv.x, 0.04, 0.96)) / uAsciiCount, clamp(cellUv.y, 0.04, 0.96));
        float glyphInk = texture2D(tAscii, auv).a;

        // Soft organic contrast dip (smooth, zero square boxes) + crisp luminous ASCII glyphs on top
        vec3 baseSoft = mix(mono, mono * 0.74, patchMask * 0.58);
        vec3 glyphCol = mix(mono * 1.42 + vec3(0.24, 0.26, 0.30), uHighlightColor * 1.12, cf * 0.62);
        mono = mix(baseSoft, glyphCol, glyphInk * patchMask * 0.88);
      }
    }

    gl_FragColor = vec4(mono, a);
  }
`;

/** Photographic Hero title ("Andy Sarne") warming softly into ivory-cream in color mode */
export const titlePlateFrag = /* glsl */ `
  uniform sampler2D tTitlePlate;
  uniform vec2 uRes;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    vec4 plate = texture2D(tTitlePlate, vUv);
    if (plate.a < 0.008) discard;
    float tooth = vnoise(vUv * vec2(320.0, 160.0));
    float clump = vnoise(vUv * vec2(96.0, 52.0) + 2.7);
    float paperTexture = mix(0.89, 1.04, tooth * 0.6 + clump * 0.4);

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    vec3 tint = mix(vec3(1.0, 1.0, 1.0), vec3(0.92, 0.97, 0.99), cf);
    vec3 col = plate.rgb * tint * paperTexture;
    gl_FragColor = vec4(col, plate.a * 0.96);
  }
`;

export const compositeFrag = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tAscii;
  uniform float uAsciiCount;
  uniform vec2 uRes;
  uniform float uPx;
  uniform float uTime;
  uniform float uExposure;
  uniform float uMotion;
  uniform float uMode;       // 0 = canister / thread, 1 = running reel, 2 = live continuous canvas
  uniform vec2 uVelVec;
  uniform vec2 uLampC;
  uniform vec2 uPointerUv;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  uniform float uWaveEdge;   // 1 while expanding ring is active, fades to 0 at completion
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    float aspect = uRes.x / max(uRes.y, 1.0);
    float tick = floor(uTime * 24.0);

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

    // Color Mode factor active across ALL stages (intro canister, running reel, and live world!)
    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);

    vec3 bg = mix(vec3(0.036, 0.037, 0.044), vec3(0.048, 0.064, 0.116), cf);
    if (uMode < 1.5) {
      vec2 p = (vUv - uLampC) * vec2(aspect, 1.0);
      float lamp = exp(-dot(p * vec2(0.76, 1.25), p * vec2(0.76, 1.25)) * 2.25);
      float wideHalo = exp(-dot(p * vec2(0.42, 0.68), p * vec2(0.42, 0.68)) * 1.3);
      vec3 lampCol = mix(vec3(0.095, 0.098, 0.106), vec3(0.118, 0.172, 0.298), cf);
      vec3 haloCol = mix(vec3(0.032, 0.033, 0.038), vec3(0.046, 0.062, 0.114), cf);
      bg += lampCol * lamp;
      bg += haloCol * wideHalo;

      // Subtle living ASCII magic shimmer drifting behind the 3D canister in the intro stage
      if (uMode < 0.5 && uMotion > 0.5 && uAsciiCount > 1.0) {
        float cellPx = 12.0 * max(uPx, 1.0);
        vec2 gridCoord = gl_FragCoord.xy / cellPx;
        vec2 cellId = floor(gridCoord);
        vec2 cellUv = fract(gridCoord);
        vec2 suv = gl_FragCoord.xy / max(uRes, vec2(1.0));

        float driftField = vnoise(gridCoord * 0.095 + vec2(uTime * 0.18, -uTime * 0.13)) * 0.62
                         + vnoise(gridCoord * 0.21 - vec2(uTime * 0.12, uTime * 0.16)) * 0.38;
        float pDist = length((suv - uPointerUv) * vec2(aspect, 1.0));
        float cursorBoost = exp(-pDist * pDist * 11.0) * 0.42;
        float ambientHalo = smoothstep(0.08, 0.85, wideHalo * 0.85 + lamp * 0.45);
        float patchMask = smoothstep(0.48, 0.72, driftField + cursorBoost) * mix(0.35, 1.0, ambientHalo);

        if (patchMask > 0.01) {
          float gTick = floor(uTime * 6.5 + hash12(cellId) * 6.0);
          float h = hash12(cellId + vec2(gTick * 17.3, gTick * 31.1));
          float glyphIdx = clamp(floor(mix(1.0, uAsciiCount - 1.0, h * (0.55 + lamp * 0.45))), 1.0, uAsciiCount - 1.0);
          vec2 auv = vec2((glyphIdx + clamp(cellUv.x, 0.04, 0.96)) / uAsciiCount, clamp(cellUv.y, 0.04, 0.96));
          float glyphInk = texture2D(tAscii, auv).a;
          vec3 glyphCol = mix(vec3(0.42, 0.45, 0.50), vec3(0.48, 0.68, 0.98), cf);
          bg = mix(bg, bg + glyphCol * 0.24, glyphInk * patchMask);
        }
      }
    }

    vec3 col = s.rgb + bg * (1.0 - s.a);

    // Subtle analog film-ring glow right along the expanding radial color wavefront
    if (uMode > 1.5 && uWaveEdge > 0.005) {
      vec2 suv = gl_FragCoord.xy / max(uRes, vec2(1.0));
      float dist = length((suv - uColorOrigin) * vec2(aspect, 1.0));
      float ring = exp(-pow((dist - uColorRadius) / 0.024, 2.0)) * uWaveEdge;
      vec3 ringTint = mix(vec3(0.84, 0.87, 0.92), vec3(0.68, 0.82, 0.98), uColorTo);
      col += ringTint * ring * 0.16;
    }

    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    if (lum > 0.64) {
      vec2 hOff = (4.5 * uPx) / max(uRes, vec2(1.0));
      float hSum = (
        dot(texture2D(tScene, clamp(uv + vec2(hOff.x, 0.0), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv - vec2(hOff.x, 0.0), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv + vec2(0.0, hOff.y), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722)) +
        dot(texture2D(tScene, clamp(uv - vec2(0.0, hOff.y), 0.001, 0.999)).rgb, vec3(0.2126, 0.7152, 0.0722))
      ) * 0.25;
      vec3 halationTint = mix(vec3(0.90, 0.91, 0.93), vec3(0.78, 0.92, 0.96), cf);
      col += halationTint * max(hSum - 0.62, 0.0) * 0.14;
    }

    // Preserve lively natural color saturation inside the color wave
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 film = mix(vec3(l), col, mix(0.10, 1.08, cf));
    film = film / (film + 0.085) * 0.94 + 0.022;
    col = mix(col, film, 0.14);

    float gFine = hash12(gl_FragCoord.xy + vec2(tick * 19.37, tick * 43.11)) - 0.5;
    float gMid = vnoise(gl_FragCoord.xy / max(1.3 * uPx, 1.0) + vec2(tick * 31.7, tick * 13.3)) - 0.5;
    float gCoarse = vnoise(gl_FragCoord.xy / max(2.8 * uPx, 1.0) + vec2(tick * 11.9, tick * 27.1)) - 0.5;
    float organicGrain = gFine * 0.44 + gMid * 0.36 + gCoarse * 0.20;
    float grainWeight = mix(0.84, 0.48, smoothstep(0.55, 0.95, lum));
    float grainAmp = mix(0.062, 0.076, step(0.5, uMode));
    col += organicGrain * grainAmp * grainWeight;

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

    vec2 vq = (vUv - 0.5) * vec2(aspect * 0.78, 1.0);
    float vig = mix(uMode < 0.5 ? 0.52 : 0.82, 1.0, smoothstep(1.08, 0.24, length(vq)));
    col *= vig;

    vec3 floorCol = mix(vec3(0.036, 0.037, 0.044), vec3(0.044, 0.058, 0.104), cf);
    col = max(col * uExposure, floorCol * step(0.01, uExposure));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export const corridorVert = /* glsl */ `
  varying vec2 vUv;
  varying float vWorldZ;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldZ = wp.z;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/** Distant vanishing-point corridor void & soft twilight/mono horizon fog */
export const corridorHorizonFrag = /* glsl */ `
  uniform vec2 uRes;
  uniform float uTime;
  uniform float uMasterAlpha;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;

  ${glslCommon}

  void main() {
    if (uMasterAlpha < 0.004) discard;
    vec2 p = vUv - 0.5;
    float d = length(p * vec2(1.35, 1.0));
    float horizon = exp(-d * d * 5.2);
    float core = exp(-d * d * 24.0);
    float breath = 0.94 + 0.06 * sin(uTime * 0.55);

    vec3 monoBg = vec3(0.036, 0.038, 0.044)
      + vec3(0.088, 0.092, 0.102) * horizon * breath
      + vec3(0.065, 0.068, 0.074) * core;

    vec3 colorBg = vec3(0.042, 0.056, 0.106)
      + vec3(0.112, 0.168, 0.304) * horizon * breath
      + vec3(0.115, 0.185, 0.330) * core;

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    vec3 col = mix(monoBg, colorBg, cf);
    gl_FragColor = vec4(col, uMasterAlpha);
  }
`;

/** Minimal architectural depth floor & ceiling plane (whisper-faint receding lines + forward pulse) */
export const corridorPlaneFrag = /* glsl */ `
  uniform vec2 uRes;
  uniform float uTime;
  uniform float uMotion;
  uniform float uMasterAlpha;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;
  varying float vWorldZ;

  ${glslCommon}

  void main() {
    if (uMasterAlpha < 0.004) discard;

    // Distance falloff: soft fade at far vanishing point and near camera
    float farFade = smoothstep(-240.0, -70.0, vWorldZ);
    float nearFade = 1.0 - smoothstep(-8.0, 14.0, vWorldZ);
    float depthFade = farFade * nearFade;
    if (depthFade < 0.005) discard;

    // Whisper-fine receding hairline architectural guides (delicate darkroom perspective, zero thick beams)
    float xDist = abs(vUv.x - 0.5) * 2.0;
    float rail1 = exp(-pow((xDist - 0.16) / 0.0024, 2.0)) * 0.34;
    float rail2 = exp(-pow((xDist - 0.44) / 0.0026, 2.0)) * 0.22;
    float rail3 = exp(-pow((xDist - 0.74) / 0.0030, 2.0)) * 0.14;

    // Slow forward-gliding depth cross-ticks moving toward the viewer
    float zScroll = vWorldZ - uTime * 22.0 * uMotion;
    float tickDist = abs(fract(zScroll / 38.0) - 0.5) * 2.0;
    float crossLine = exp(-pow(tickDist / 0.010, 2.0)) * 0.16 * smoothstep(0.92, 0.14, xDist);

    float line = clamp(rail1 + rail2 + rail3 + crossLine, 0.0, 1.0);
    float centerGlow = exp(-xDist * xDist * 4.2) * 0.045;
    float alpha = (line * 0.34 + centerGlow) * depthFade * uMasterAlpha;
    if (alpha < 0.004) discard;

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    vec3 monoCol = vec3(0.56, 0.58, 0.62);
    vec3 colorCol = vec3(0.46, 0.68, 0.96);
    vec3 col = mix(monoCol, colorCol, cf);

    gl_FragColor = vec4(col, alpha);
  }
`;

/** 3D Z-depth floating darkroom artwork plate with atmospheric depth fog & ASCII magic */
export const corridorSpriteFrag = /* glsl */ `
  uniform sampler2D tLayer;
  uniform sampler2D tAscii;
  uniform float uAsciiCount;
  uniform float uOpacity;
  uniform float uMasterAlpha;
  uniform vec3 uShadowColor;
  uniform vec3 uMidColor;
  uniform vec3 uHighlightColor;
  uniform vec2 uRes;
  uniform float uPx;
  uniform float uTime;
  uniform float uMotion;
  uniform vec2 uPointerUv;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;
  varying float vWorldZ;

  ${glslCommon}

  void main() {
    if (uMasterAlpha < 0.004) discard;
    vec4 tex = texture2D(tLayer, vUv);

    float farFade = smoothstep(-230.0, -135.0, vWorldZ);
    float nearFade = 1.0 - smoothstep(2.0, 18.0, vWorldZ);
    float a = tex.a * uOpacity * farFade * nearFade * uMasterAlpha;
    if (a < 0.004) discard;

    float lum = dot(tex.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 col = mix(vec3(lum), tex.rgb, 0.05);

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    if (cf > 0.001) {
      vec3 cCol = mix(uShadowColor, uMidColor, smoothstep(0.06, 0.52, lum));
      cCol = mix(cCol, uHighlightColor, smoothstep(0.50, 0.92, lum));
      col = mix(col, max(cCol, vec3(0.042, 0.052, 0.088)), cf);
    }

    // Distance atmospheric mist blending distant plates softly into the corridor void
    float mistAmt = 1.0 - smoothstep(-210.0, -55.0, vWorldZ);
    vec3 mistCol = mix(vec3(0.055, 0.058, 0.065), vec3(0.085, 0.125, 0.235), cf);
    col = mix(col, mistCol, mistAmt * 0.58);

    // Living organic ASCII shimmer on approaching planes
    if (uMotion > 0.5 && tex.a > 0.16) {
      float cellPx = 10.5 * max(uPx, 1.0);
      vec2 gridCoord = gl_FragCoord.xy / cellPx;
      vec2 cellId = floor(gridCoord);
      vec2 cellUv = fract(gridCoord);
      vec2 suv = gl_FragCoord.xy / max(uRes, vec2(1.0));
      float asp = uRes.x / max(uRes.y, 1.0);

      float driftField = vnoise(gridCoord * 0.11 + vec2(uTime * 0.20, -uTime * 0.15)) * 0.65
                       + vnoise(gridCoord * 0.24 - vec2(uTime * 0.13, uTime * 0.18)) * 0.35;
      float pDist = length((suv - uPointerUv) * vec2(asp, 1.0));
      float cursorBoost = exp(-pDist * pDist * 14.0) * 0.44;
      float patchMask = smoothstep(0.52, 0.72, driftField + cursorBoost);

      if (patchMask > 0.01) {
        float tick = floor(uTime * 7.0 + hash12(cellId) * 6.0);
        float jitter = (hash12(cellId + vec2(tick * 13.7, tick * 29.3)) - 0.5) * 4.5;
        float glyphIdx = clamp(floor(lum * (uAsciiCount - 1.0) + jitter), 1.0, uAsciiCount - 1.0);
        vec2 auv = vec2((glyphIdx + clamp(cellUv.x, 0.04, 0.96)) / uAsciiCount, clamp(cellUv.y, 0.04, 0.96));
        float glyphInk = texture2D(tAscii, auv).a;

        vec3 glyphCol = mix(col * 1.45 + vec3(0.24, 0.26, 0.30), uHighlightColor * 1.12, cf * 0.62);
        col = mix(col, glyphCol, glyphInk * patchMask * 0.85);
      }
    }

    gl_FragColor = vec4(col, a);
  }
`;

/** 3D Z-depth drifting whisper-word coming from afar toward the viewer (click-to-dissolve into ASCII!) */
export const corridorWordFrag = /* glsl */ `
  uniform sampler2D tWord;
  uniform sampler2D tAscii;
  uniform float uAsciiCount;
  uniform float uMasterAlpha;
  uniform float uDissolve;
  uniform float uAccent;
  uniform vec2 uRes;
  uniform float uPx;
  uniform float uTime;
  uniform float uMotion;
  uniform vec2 uColorOrigin;
  uniform float uColorRadius;
  uniform float uColorFrom;
  uniform float uColorTo;
  varying vec2 vUv;
  varying float vWorldZ;

  ${glslCommon}

  void main() {
    if (uMasterAlpha < 0.004 || uDissolve > 0.99) discard;

    // Slight vertical scatter & dissolve breakup when clicked
    vec2 sampleUv = vUv;
    if (uDissolve > 0.001) {
      float n = vnoise(vUv * 18.0 + uTime * 3.0) - 0.5;
      sampleUv.x += n * uDissolve * 0.08;
      sampleUv.y -= uDissolve * 0.14;
    }

    vec4 tex = texture2D(tWord, clamp(sampleUv, vec2(0.0), vec2(1.0)));

    float farFade = smoothstep(-225.0, -115.0, vWorldZ);
    float nearFade = 1.0 - smoothstep(2.0, 16.0, vWorldZ);
    float dissolveFade = 1.0 - smoothstep(0.18, 0.98, uDissolve);
    float a = tex.a * farFade * nearFade * dissolveFade * uMasterAlpha;
    if (a < 0.004) discard;

    float cf = radialColorFactor(gl_FragCoord.xy, uRes, uColorOrigin, uColorRadius, uColorFrom, uColorTo);
    vec3 monoInk = mix(vec3(0.76, 0.78, 0.80), vec3(0.95, 0.95, 0.93), smoothstep(-140.0, -20.0, vWorldZ));
    vec3 colorInk = mix(
      vec3(0.62, 0.76, 0.96),
      mix(vec3(0.92, 0.96, 1.0), vec3(0.68, 0.94, 0.86), uAccent),
      smoothstep(-140.0, -20.0, vWorldZ)
    );
    vec3 col = mix(monoInk, colorInk, cf);

    // Subtle organic ASCII pulse on edges + bright ASCII burst while dissolving on click
    if (uMotion > 0.5 && uAsciiCount > 1.0) {
      float cellPx = 9.5 * max(uPx, 1.0);
      vec2 gridCoord = gl_FragCoord.xy / cellPx;
      vec2 cellId = floor(gridCoord);
      vec2 cellUv = fract(gridCoord);
      float drift = vnoise(gridCoord * 0.16 + vec2(uTime * 0.28, -uTime * 0.18));
      float asciiMask = max(smoothstep(0.62, 0.80, drift) * 0.55, smoothstep(0.02, 0.42, uDissolve));

      if (asciiMask > 0.02) {
        float tick = floor(uTime * 9.0 + hash12(cellId) * 7.0);
        float glyphIdx = clamp(floor(hash12(cellId + vec2(tick * 19.1, tick * 7.3)) * (uAsciiCount - 1.0)) + 1.0, 1.0, uAsciiCount - 1.0);
        vec2 auv = vec2((glyphIdx + clamp(cellUv.x, 0.04, 0.96)) / uAsciiCount, clamp(cellUv.y, 0.04, 0.96));
        float glyphInk = texture2D(tAscii, auv).a;
        vec3 flashCol = mix(vec3(1.0), vec3(0.76, 0.92, 1.0), cf);
        col = mix(col, flashCol * 1.15, glyphInk * asciiMask * 0.85);
      }
    }

    // Distance haze pulls far words softly into twilight mist
    float mist = 1.0 - smoothstep(-210.0, -48.0, vWorldZ);
    vec3 mistCol = mix(vec3(0.16, 0.17, 0.19), vec3(0.24, 0.34, 0.54), cf);
    col = mix(col, mistCol, mist * 0.48);

    gl_FragColor = vec4(col, a);
  }
`;
