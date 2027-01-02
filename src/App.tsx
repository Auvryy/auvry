import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  certificates,
  flashFrames,
  projects,
  site,
  worldAsset,
  worldLayerAssets,
  type ProjectItem,
} from './content';
import { Sound } from './engine/sound';
import { V2Engine, type EnginePhase } from './engine/V2Engine';
import { TECH_LOGOS, TechLogo } from './components/TechIcons';
import { FilmFrame } from './components/FilmFrame';
import { ProjectLightbox } from './components/ProjectLightbox';
import { CertificateLightbox } from './components/CertificateLightbox';

type ActiveZone = 'hero' | 'about' | 'work' | 'contact';

const INTERACTIVE_SELECTOR =
  'a, button, input, textarea, select, video, [role="button"], .v2-strip-cell, .v2-strip-caption-btn, .v2-blog-preview, .v2-cert-link, .v2-lightbox';

export default function App() {
  const appRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<V2Engine | null>(null);
  const soundRef = useRef<Sound | null>(null);
  const holdBarRef = useRef<HTMLDivElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const scrollCueRef = useRef<HTMLSpanElement | null>(null);
  const aboutRef = useRef<HTMLElement | null>(null);
  const workRunwayRef = useRef<HTMLElement | null>(null);
  const stripViewportRef = useRef<HTMLDivElement | null>(null);
  const stripTrackRef = useRef<HTMLDivElement | null>(null);
  const contactRef = useRef<HTMLElement | null>(null);
  const maxShiftXRef = useRef<number>(0);
  const holdDownAtRef = useRef<number>(0);
  const phaseRef = useRef<EnginePhase>('loading');
  const lightboxOpenRef = useRef<boolean>(false);
  const colorModeRef = useRef<boolean>(true);
  const alterModeRef = useRef<boolean>(false);

  // Smooth scroll refs (shared between wheel damper, nav jumps, and rAF strip damper)
  const wheelTargetYRef = useRef<number>(0);
  const wheelActiveRef = useRef<boolean>(false);
  const smoothStripRef = useRef<number>(0);

  const [phase, setPhase] = useState<EnginePhase>('loading');
  const [loadPct, setLoadPct] = useState(0);
  const [soundOn, setSoundOn] = useState(false);
  const [holdingUi, setHoldingUi] = useState(false);
  const [nudgeHold, setNudgeHold] = useState(false);
  const [activeZone, setActiveZone] = useState<ActiveZone>('hero');
  const [activeFrameIdx, setActiveFrameIdx] = useState(0);
  const [isScrolled, setIsScrolled] = useState(false);
  const [colorMode, setColorMode] = useState(true);
  const [alterMode, setAlterMode] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [certIdx, setCertIdx] = useState<number | null>(null);

  phaseRef.current = phase;
  lightboxOpenRef.current = lightboxIdx !== null || certIdx !== null;
  colorModeRef.current = colorMode;
  alterModeRef.current = alterMode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sound = new Sound();
    soundRef.current = sound;
    sound.onChange = (audible) => setSoundOn(audible);
    setSoundOn(sound.audible);

    const engine = new V2Engine(canvas, {
      reducedMotion,
      frames: flashFrames,
      worldUrl: worldAsset,
      layerUrls: worldLayerAssets,
      author: site.author,
      sound,
      onProgress: (fraction) => setLoadPct(Math.round(fraction * 100)),
      onPhaseChange: (nextPhase) => {
        setPhase(nextPhase);
        if (nextPhase !== 'hold') {
          setHoldingUi(false);
          setNudgeHold(false);
        }
        if (nextPhase === 'live') {
          wheelActiveRef.current = false;
          wheelTargetYRef.current = 0;
          smoothStripRef.current = 0;
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      },
      onHold: (p) => {
        holdBarRef.current?.style.setProperty('--hold', p.toFixed(3));
      },
    });
    engineRef.current = engine;
    engine.start();

    let disposed = false;
    void Promise.all([
      engine.load(),
      sound.load([
        `${import.meta.env.BASE_URL}sound/click-1.wav`,
        `${import.meta.env.BASE_URL}sound/click-2.wav`,
      ]),
    ]).catch((err) => {
      if (!disposed) console.error(err);
    });

    const onPointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
      engine.setPointer({ x: nx, y: ny });
    };
    const onPointerLeave = () => engine.setPointer(null);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    (window as unknown as {
      __auvryV2?: {
        skip: () => void;
        replay: () => void;
        phase: () => EnginePhase;
        colorMode: () => boolean;
        alterMode: () => boolean;
        setAlter: (on: boolean) => void;
      };
    }).__auvryV2 = {
      skip: () => engine.skipIntro(),
      replay: () => engine.replay(),
      phase: () => phaseRef.current,
      colorMode: () => colorModeRef.current,
      alterMode: () => alterModeRef.current,
      setAlter: (on: boolean) => {
        engine.setAlterMode(on);
        setAlterMode(on);
      },
    };

    return () => {
      disposed = true;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      engine.dispose();
      sound.dispose();
      engineRef.current = null;
      soundRef.current = null;
    };
  }, []);

  // Hold interaction during canister phase
  useEffect(() => {
    if (phase !== 'hold') return;
    const engine = engineRef.current;
    const sound = soundRef.current;
    if (!engine) return;

    let nudgeTimer: number | null = null;
    const triggerNudge = () => {
      setNudgeHold(true);
      if (nudgeTimer !== null) window.clearTimeout(nudgeTimer);
      nudgeTimer = window.setTimeout(() => setNudgeHold(false), 500);
    };

    const startHold = (target: EventTarget | null) => {
      if (target instanceof Element && target.closest('button, a')) return;
      holdDownAtRef.current = performance.now();
      void sound?.unlock();
      setHoldingUi(true);
      engine.hold(true);
    };

    const endHold = () => {
      if (holdDownAtRef.current > 0) {
        const elapsed = performance.now() - holdDownAtRef.current;
        holdDownAtRef.current = 0;
        if (elapsed < 260 && phaseRef.current === 'hold') {
          triggerNudge();
        }
      }
      setHoldingUi(false);
      engine.hold(false);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      startHold(e.target);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'Enter') {
        if (e.target instanceof Element && e.target.closest('button, a')) return;
        e.preventDefault();
        if (!e.repeat) {
          holdDownAtRef.current = performance.now();
          void sound?.unlock();
          setHoldingUi(true);
          engine.hold(true);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        if (e.target instanceof Element && e.target.closest('button, a')) return;
        endHold();
      }
    };
    const preventMenu = (e: Event) => e.preventDefault();

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointerup', endHold);
    window.addEventListener('pointercancel', endHold);
    window.addEventListener('blur', endHold);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('contextmenu', preventMenu);

    return () => {
      if (nudgeTimer !== null) window.clearTimeout(nudgeTimer);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', endHold);
      window.removeEventListener('pointercancel', endHold);
      window.removeEventListener('blur', endHold);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('contextmenu', preventMenu);
      engine.hold(false);
    };
  }, [phase]);

  // Click anywhere in FREE SPACE (outside links/buttons/cards) to expand radial Color Mode wave
  useEffect(() => {
    if (phase !== 'live') return;

    let downX = 0;
    let downY = 0;
    let downTime = 0;
    let downEligible = false;

    const onPointerDown = (e: PointerEvent) => {
      if (lightboxOpenRef.current) {
        downEligible = false;
        return;
      }
      if (e.pointerType === 'mouse' && e.button !== 0) {
        downEligible = false;
        return;
      }
      const target = e.target as Element | null;
      if (target && target.closest(INTERACTIVE_SELECTOR)) {
        downEligible = false;
        return;
      }
      downEligible = true;
      downX = e.clientX;
      downY = e.clientY;
      downTime = performance.now();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!downEligible || lightboxOpenRef.current) return;
      downEligible = false;

      const target = e.target as Element | null;
      if (target && target.closest(INTERACTIVE_SELECTOR)) return;

      // Ignore drags, scrolls, or text selections
      const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
      const elapsed = performance.now() - downTime;
      const sel = window.getSelection()?.toString().trim() ?? '';
      if (moved > 8 || elapsed > 550 || sel.length > 0) return;

      const cx = e.clientX;
      const cy = e.clientY;

      // In Alter 3D perspective mode, clicking a passing word dissolves it into ASCII shimmer!
      if (alterModeRef.current && engineRef.current?.tryClickCorridorWord(cx, cy)) {
        void soundRef.current?.unlock();
        soundRef.current?.click(0.46, 0, 1);
        return;
      }

      const nextColor = !colorModeRef.current;

      // Compute exact per-element wave arrival delay so project frames & acetate bloom right as the GPU ring crosses them!
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const maxDist = Math.max(
        1,
        Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)),
      );
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const waveTargets = appRef.current?.querySelectorAll<HTMLElement>(
        '.v2-strip-cell, .v2-blog-preview, .v2-strip-tape, .v2-film, .v2-stack__item, .v2-about-portrait',
      );
      waveTargets?.forEach((el) => {
        if (reduced) {
          el.style.setProperty('--wave-delay', '0ms');
          return;
        }
        const r = el.getBoundingClientRect();
        const ex = r.left + r.width * 0.5;
        const ey = r.top + r.height * 0.5;
        const dist = Math.hypot(ex - cx, ey - cy);
        const delayMs = Math.round(Math.min(1, dist / maxDist) * 520);
        el.style.setProperty('--wave-delay', `${delayMs}ms`);
      });

      void soundRef.current?.unlock();
      soundRef.current?.click(nextColor ? 0.52 : 0.42, 0, nextColor ? 0 : 1);
      engineRef.current?.triggerColorWave(cx, cy, nextColor);
      setColorMode(nextColor);
    };

    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [phase]);

  // Silky-smooth inertial scroll + 1:1 damped horizontal 35mm film-strip & WebGL camera sync
  useEffect(() => {
    if (phase !== 'live') {
      engineRef.current?.setCameraPixels(0, 0);
      return;
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafLoop = 0;
    let lastTime = performance.now() / 1000;
    let lastProgrammaticY = window.scrollY;
    wheelTargetYRef.current = window.scrollY;

    const measure = () => {
      const runway = workRunwayRef.current;
      const vp = stripViewportRef.current;
      const track = stripTrackRef.current;
      const about = aboutRef.current;
      const contact = contactRef.current;

      if (runway && vp && track) {
        const maxShift = Math.max(0, track.scrollWidth - vp.clientWidth);
        maxShiftXRef.current = maxShift;
        runway.style.height = `${Math.round(window.innerHeight + maxShift)}px`;
      }

      if (about && runway && contact) {
        const diag = window.innerWidth < 820 ? 0.22 : 0.34;
        const workTopY = runway.offsetTop;
        const aboutCenterY = about.offsetTop + about.offsetHeight * 0.5 - window.innerHeight * 0.5;
        const aboutCenterX = aboutCenterY * diag;
        const workStartX = workTopY * diag;
        const afterContactY =
          contact.offsetTop -
          (workTopY + maxShiftXRef.current) +
          contact.offsetHeight * 0.5 -
          window.innerHeight * 0.5;
        const contactCenterY = workTopY + afterContactY;
        const contactCenterX = workStartX + maxShiftXRef.current + afterContactY * diag;
        engineRef.current?.setLayoutMetrics({
          aboutCenterX,
          aboutCenterY,
          workStartX,
          workTopY,
          workShiftX: maxShiftXRef.current,
          contactCenterX,
          contactCenterY,
        });
      }
    };

    // Smooth wheel damper (non-hijacking: cancels immediately on scrollbar drag, touch, or nav jump)
    const onWheel = (e: WheelEvent) => {
      if (reducedMotion || lightboxOpenRef.current || e.ctrlKey) return;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (maxScroll <= 0) return;

      e.preventDefault();
      let delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (e.deltaMode === 1) delta *= 34;
      else if (e.deltaMode === 2) delta *= window.innerHeight * 0.85;

      if (!wheelActiveRef.current) {
        wheelTargetYRef.current = window.scrollY;
        wheelActiveRef.current = true;
      }
      wheelTargetYRef.current = Math.max(0, Math.min(maxScroll, wheelTargetYRef.current + delta));
    };

    const cancelWheel = () => {
      wheelActiveRef.current = false;
      wheelTargetYRef.current = window.scrollY;
    };

    const onNativeScroll = () => {
      // Detect external scrollbar drag / programmatic scrollTo -> cancel wheel chase immediately
      if (wheelActiveRef.current && Math.abs(window.scrollY - lastProgrammaticY) > 6) {
        wheelActiveRef.current = false;
        wheelTargetYRef.current = window.scrollY;
      }
    };

    const tickScroll = () => {
      rafLoop = requestAnimationFrame(tickScroll);
      const now = performance.now() / 1000;
      const dt = Math.min(0.05, Math.max(0.001, now - lastTime));
      lastTime = now;

      // 1) Smoothly glide window.scrollY toward wheelTargetY when desktop mouse/trackpad scrolling
      if (wheelActiveRef.current && !lightboxOpenRef.current) {
        const curY = window.scrollY;
        const diff = wheelTargetYRef.current - curY;
        if (Math.abs(diff) < 0.6) {
          lastProgrammaticY = wheelTargetYRef.current;
          window.scrollTo(0, wheelTargetYRef.current);
          wheelActiveRef.current = false;
        } else {
          const nextY = curY + diff * (1 - Math.exp(-dt * 8.5));
          lastProgrammaticY = nextY;
          window.scrollTo(0, nextY);
        }
      }

      // 2) Compute exact runway progress and critically damp the horizontal 35mm film strip
      const runway = workRunwayRef.current;
      const track = stripTrackRef.current;
      const about = aboutRef.current;
      const contact = contactRef.current;

      const y = window.scrollY;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const p = Math.max(0, Math.min(1, y / maxScroll));

      if (progressFillRef.current) {
        progressFillRef.current.style.transform = `scaleX(${p.toFixed(4)})`;
      }
      if (scrollCueRef.current) {
        const fade = Math.max(0, 1 - Math.max(0, (p - 0.015) / 0.07));
        scrollCueRef.current.style.opacity = fade.toFixed(3);
      }
      setIsScrolled((prev) => {
        const next = y > 40;
        return prev === next ? prev : next;
      });
      if (alterModeRef.current && y > window.innerHeight * 0.22) {
        engineRef.current?.setAlterMode(false);
        setAlterMode(false);
      }

      const runwayTop = runway?.offsetTop ?? window.innerHeight * 2;
      const maxShift = maxShiftXRef.current;
      const runwayEnd = runwayTop + maxShift;
      const diag = window.innerWidth < 820 ? 0.22 : 0.34;

      let targetShift = 0;
      let camY = y;

      if (y <= runwayTop) {
        targetShift = 0;
        camY = y;
      } else if (y < runwayEnd) {
        targetShift = y - runwayTop;
        camY = runwayTop;
      } else {
        targetShift = maxShift;
        camY = runwayTop + (y - runwayEnd);
      }

      // Silky cinema-reel damping on horizontal strip (1:1 synced with diagonal + sideways WebGL camera!)
      if (reducedMotion) {
        smoothStripRef.current = targetShift;
      } else {
        const kStrip = 1 - Math.exp(-dt * 10.5);
        smoothStripRef.current += (targetShift - smoothStripRef.current) * kStrip;
        if (Math.abs(targetShift - smoothStripRef.current) < 0.25) {
          smoothStripRef.current = targetShift;
        }
      }

      const stripShift = smoothStripRef.current;
      if (track) {
        track.style.transform = `translate3d(${(-stripShift).toFixed(1)}px, 0, 0)`;
      }
      engineRef.current?.setCameraPixels(camY * diag + stripShift, camY);

      if (maxShift > 1) {
        const frac = Math.max(0, Math.min(1, stripShift / maxShift));
        const idx = Math.round(frac * (projects.length - 1));
        setActiveFrameIdx((prev) => (prev === idx ? prev : idx));
      }

      const probe = y + window.innerHeight * 0.42;
      const contactTop = contact?.offsetTop ?? Infinity;
      const aboutTop = about?.offsetTop ?? Infinity;
      const nextZone: ActiveZone =
        probe >= contactTop ? 'contact' : probe >= runwayTop ? 'work' : probe >= aboutTop ? 'about' : 'hero';
      setActiveZone((prev) => (prev === nextZone ? prev : nextZone));
    };

    const initRaf = requestAnimationFrame(() => {
      measure();
      tickScroll();
    });

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('scroll', onNativeScroll, { passive: true });
    window.addEventListener('touchstart', cancelWheel, { passive: true });
    window.addEventListener('keydown', cancelWheel, { passive: true });
    window.addEventListener('resize', measure, { passive: true });

    const ro = new ResizeObserver(measure);
    if (stripTrackRef.current) ro.observe(stripTrackRef.current);

    return () => {
      cancelAnimationFrame(initRaf);
      cancelAnimationFrame(rafLoop);
      ro.disconnect();
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('scroll', onNativeScroll);
      window.removeEventListener('touchstart', cancelWheel);
      window.removeEventListener('keydown', cancelWheel);
      window.removeEventListener('resize', measure);
    };
  }, [phase]);

  const scrollToSection = useCallback((zone: ActiveZone) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    soundRef.current?.click(0.45, 0, 1);
    if (zone !== 'hero' && alterModeRef.current) {
      engineRef.current?.setAlterMode(false);
      setAlterMode(false);
    }

    let targetY = 0;
    if (zone !== 'hero') {
      const target =
        zone === 'about'
          ? aboutRef.current
          : zone === 'work'
            ? workRunwayRef.current
            : contactRef.current;
      if (!target) return;
      targetY = target.offsetTop;
    }

    if (reduced) {
      wheelActiveRef.current = false;
      window.scrollTo({ top: targetY, behavior: 'auto' });
      return;
    }
    wheelTargetYRef.current = targetY;
    wheelActiveRef.current = true;
  }, []);

  const stepFilmStrip = useCallback(
    (delta: number) => {
      const runway = workRunwayRef.current;
      if (!runway || maxShiftXRef.current <= 0) return;
      const nextIdx = Math.max(0, Math.min(projects.length - 1, activeFrameIdx + delta));
      const targetShift = (nextIdx / Math.max(1, projects.length - 1)) * maxShiftXRef.current;
      const targetY = Math.round(runway.offsetTop + targetShift);
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      soundRef.current?.click(0.48, 0, delta > 0 ? 0 : 1);
      if (reduced) {
        wheelActiveRef.current = false;
        window.scrollTo({ top: targetY, behavior: 'auto' });
      } else {
        wheelTargetYRef.current = targetY;
        wheelActiveRef.current = true;
      }
    },
    [activeFrameIdx],
  );

  const toggleSound = useCallback(async () => {
    const sound = soundRef.current;
    if (!sound) return;
    const next = !sound.enabled;
    sound.setEnabled(next);
    if (next) {
      await sound.unlock();
      sound.click(0.65, 0, 0);
    }
  }, []);

  const handleSkip = useCallback(() => {
    void soundRef.current?.unlock();
    engineRef.current?.skipIntro();
  }, []);

  const toggleAlter = useCallback(() => {
    const next = !alterModeRef.current;
    void soundRef.current?.unlock();
    soundRef.current?.click(next ? 0.62 : 0.48, 0, next ? 0 : 1);
    if (next && window.scrollY > 8) {
      wheelActiveRef.current = false;
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    engineRef.current?.setAlterMode(next);
    setAlterMode(next);
  }, []);

  const handleReplay = useCallback(() => {
    void soundRef.current?.unlock();
    setLightboxIdx(null);
    setCertIdx(null);
    setAlterMode(false);
    setColorMode(true);
    wheelActiveRef.current = false;
    window.scrollTo({ top: 0, behavior: 'auto' });
    engineRef.current?.replay();
  }, []);

  const openCert = useCallback((idx: number) => {
    void soundRef.current?.unlock();
    soundRef.current?.click(0.56, 0, 0);
    wheelActiveRef.current = false;
    setCertIdx(idx);
  }, []);

  const closeCert = useCallback(() => {
    soundRef.current?.click(0.42, 0, 1);
    setCertIdx(null);
  }, []);

  const prevCert = useCallback(() => {
    soundRef.current?.click(0.48, 0, 1);
    setCertIdx((prev) => (prev === null ? null : (prev - 1 + certificates.length) % certificates.length));
  }, []);

  const nextCert = useCallback(() => {
    soundRef.current?.click(0.48, 0, 0);
    setCertIdx((prev) => (prev === null ? null : (prev + 1) % certificates.length));
  }, []);

  const openProject = useCallback((project: ProjectItem) => {
    const idx = projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) {
      void soundRef.current?.unlock();
      soundRef.current?.click(0.62, 0, 0);
      wheelActiveRef.current = false;
      setLightboxIdx(idx);
    }
  }, []);

  const closeLightbox = useCallback(() => {
    soundRef.current?.click(0.42, 0, 1);
    setLightboxIdx(null);
  }, []);

  const prevProject = useCallback(() => {
    soundRef.current?.click(0.48, 0, 1);
    setLightboxIdx((prev) => (prev === null ? null : (prev - 1 + projects.length) % projects.length));
  }, []);

  const nextProject = useCallback(() => {
    soundRef.current?.click(0.48, 0, 0);
    setLightboxIdx((prev) => (prev === null ? null : (prev + 1) % projects.length));
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || lightboxOpenRef.current) return;
      if (e.key === 'Escape' && phase === 'live' && alterModeRef.current) {
        e.preventDefault();
        engineRef.current?.setAlterMode(false);
        setAlterMode(false);
      } else if (e.key === 'Escape' && phase !== 'live' && phase !== 'loading') {
        e.preventDefault();
        handleSkip();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        void toggleSound();
      } else if ((e.key === 'r' || e.key === 'R') && phase === 'live') {
        e.preventDefault();
        handleReplay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleReplay, handleSkip, phase, toggleSound]);

  const activeLightboxProject = lightboxIdx !== null ? projects[lightboxIdx] ?? null : null;
  const activeCert = certIdx !== null ? certificates[certIdx] ?? null : null;
  const isLightboxOpen = activeLightboxProject !== null || activeCert !== null;

  const acetateStyle = {
    '--acetate-tex': `url("${import.meta.env.BASE_URL}frames/film-acetate.webp")`,
  } as CSSProperties;

  return (
    <div
      ref={appRef}
      style={acetateStyle}
      className={`v2-app phase-${phase}${isLightboxOpen ? ' has-lightbox' : ''}${colorMode ? ' is-color' : ''}${alterMode ? ' is-alter' : ''}`}
    >
      <canvas ref={canvasRef} className="v2-canvas" aria-hidden="true" />

      <h1 className="sr-only">
        {site.author} — {site.name}
      </h1>

      {phase === 'loading' && (
        <div className="v2-loading" role="status" aria-live="polite">
          <span className="v2-text-dim">{String(loadPct).padStart(2, '0')}</span>
        </div>
      )}

      {phase !== 'loading' && (
        <header
          className={`v2-topbar${phase === 'live' && isScrolled ? ' is-scrolled' : ''}`}
          aria-label="Navigation"
          aria-hidden={isLightboxOpen}
        >
          <button
            type="button"
            className="v2-brand"
            onClick={() => (phase === 'live' ? scrollToSection('hero') : handleSkip())}
          >
            {site.name}
          </button>

          {phase === 'live' && (
            <nav className="v2-nav" aria-label="Sections">
              <button
                type="button"
                className={`v2-link${activeZone === 'about' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('about')}
              >
                About
              </button>
              <button
                type="button"
                className={`v2-link${activeZone === 'work' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('work')}
              >
                Work
              </button>
              <button
                type="button"
                className={`v2-link${activeZone === 'contact' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('contact')}
              >
                Contact
              </button>
            </nav>
          )}

          <div className="v2-topbar__right">
            {phase === 'live' && (
              <button type="button" className="v2-link" onClick={handleReplay}>
                Replay
              </button>
            )}
            <button
              type="button"
              className="v2-link"
              onClick={() => void toggleSound()}
              aria-pressed={soundOn}
              aria-label={soundOn ? 'Turn sound off' : 'Turn sound on'}
            >
              {soundOn ? 'Audio on' : 'Audio off'}
            </button>
          </div>
        </header>
      )}

      {phase === 'hold' && (
        <div
          ref={holdBarRef}
          className={`v2-hold${holdingUi ? ' is-holding' : ''}${nudgeHold ? ' is-nudge' : ''}`}
          role="region"
          aria-label="Film loader"
        >
          <p className="v2-hold__label">Hold</p>
          <div className="v2-hold__track" aria-hidden="true">
            <div className="v2-hold__fill" />
          </div>
        </div>
      )}

      {(phase === 'hold' || phase === 'thread' || phase === 'reel') && (
        <div className="v2-flash-hud">
          <button type="button" className="v2-link v2-link--quiet" onClick={handleSkip}>
            Skip
          </button>
        </div>
      )}

      {phase === 'live' && (
        <>
          <main className="v2-flow" aria-hidden={isLightboxOpen}>
            <div className="v2-hero-spacer" aria-hidden="true" />

            <section ref={aboutRef} id="about" className="v2-section v2-section--about" aria-label="About and stack">
              <div className="v2-about-grid">
                <div className="v2-about">
                  <h2 className="v2-section-title">About</h2>
                  <p className="v2-bio">{site.bio}</p>

                  <ul className="v2-stack" aria-label="Technology stack">
                    {TECH_LOGOS.map((tech) => (
                      <li
                        key={tech.id}
                        className="v2-stack__item"
                        title={tech.name}
                        aria-label={tech.name}
                      >
                        <TechLogo item={tech} />
                        <span className="sr-only">{tech.name}</span>
                        <span className="v2-stack__tip" aria-hidden="true">
                          {tech.name}
                        </span>
                      </li>
                    ))}
                  </ul>

                  <div className="v2-certs" aria-label="Certifications">
                    <span className="v2-certs__label">Certifications</span>
                    <ul className="v2-certs__list">
                      {certificates.map((cert, idx) => (
                        <li key={cert.id}>
                          <button
                            type="button"
                            className="v2-cert-link"
                            onClick={() => openCert(idx)}
                            tabIndex={isLightboxOpen ? -1 : 0}
                          >
                            <span className="v2-cert-link__title">{cert.title}</span>
                            <span className="v2-cert-link__meta">
                              {cert.issuer} · {cert.date} ↗
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <figure className="v2-about-portrait">
                  <img
                    src={site.avatar}
                    alt={site.author}
                    className="v2-about-portrait__img"
                  />
                </figure>
              </div>
            </section>

            <section ref={workRunwayRef} id="work" className="v2-work-runway" aria-label="Selected work">
              <div className="v2-work-sticky">
                <div className="v2-work-head">
                  <h2 className="v2-section-title">Selected Work</h2>

                  <div className="v2-strip-controls">
                    <button
                      type="button"
                      className="v2-link v2-link--quiet"
                      onClick={() => stepFilmStrip(-1)}
                      disabled={activeFrameIdx === 0}
                      aria-label="Previous project frame"
                      tabIndex={isLightboxOpen ? -1 : 0}
                    >
                      ←
                    </button>
                    <span className="v2-mono-quiet">
                      {String(activeFrameIdx + 1).padStart(2, '0')} / {String(projects.length).padStart(2, '0')}
                    </span>
                    <button
                      type="button"
                      className="v2-link v2-link--quiet"
                      onClick={() => stepFilmStrip(1)}
                      disabled={activeFrameIdx === projects.length - 1}
                      aria-label="Next project frame"
                      tabIndex={isLightboxOpen ? -1 : 0}
                    >
                      →
                    </button>
                  </div>
                </div>

                <div ref={stripViewportRef} className="v2-strip-viewport">
                  <div ref={stripTrackRef} className="v2-strip-track">
                    <div className="v2-strip-tape">
                      <div className="v2-strip-rail v2-strip-rail--top" aria-hidden="true">
                        <div className="v2-film__sprockets" />
                      </div>

                      <div className="v2-strip-frames">
                        {projects.map((project) => (
                          <button
                            key={project.id}
                            type="button"
                            className="v2-strip-cell"
                            onClick={() => openProject(project)}
                            tabIndex={isLightboxOpen ? -1 : 0}
                          >
                            <div className="v2-strip-cell__gate">
                              <img
                                src={project.image}
                                alt={`${project.title} screenshot`}
                                className={`v2-plate__img${project.id === 'snarx' ? ' v2-plate__img--contain' : ''}`}
                              />
                            </div>
                          </button>
                        ))}
                      </div>

                      <div className="v2-strip-rail v2-strip-rail--bottom" aria-hidden="true">
                        <div className="v2-film__sprockets" />
                      </div>
                    </div>

                    <div className="v2-strip-captions">
                      {projects.map((project) => (
                        <button
                          key={project.id}
                          type="button"
                          className="v2-strip-caption-btn"
                          onClick={() => openProject(project)}
                          tabIndex={-1}
                        >
                          <span className="v2-plate__title">{project.title}</span>
                          <span className="v2-plate__note">{project.note}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section ref={contactRef} id="contact" className="v2-section v2-section--contact" aria-label="Contact and journal">
              <div className="v2-contact-grid">
                <div className="v2-contact">
                  <h2 className="v2-section-title">Contact</h2>
                  <p className="v2-contact__line">
                    {site.author} — {site.name}
                  </p>
                  <div className="v2-contact__actions">
                    <a
                      href={site.email}
                      className="v2-link v2-link--strong"
                      tabIndex={isLightboxOpen ? -1 : 0}
                    >
                      Email ↗
                    </a>
                    <a
                      href={site.github}
                      target="_blank"
                      rel="noreferrer"
                      className="v2-link"
                      tabIndex={isLightboxOpen ? -1 : 0}
                    >
                      GitHub ↗
                    </a>
                    <a
                      href={site.linkedin}
                      target="_blank"
                      rel="noreferrer"
                      className="v2-link"
                      tabIndex={isLightboxOpen ? -1 : 0}
                    >
                      LinkedIn ↗
                    </a>
                  </div>
                  <p className="v2-contact__email">{site.emailLabel}</p>
                  <button
                    type="button"
                    className="v2-link v2-link--quiet v2-contact__top"
                    onClick={() => scrollToSection('hero')}
                    tabIndex={isLightboxOpen ? -1 : 0}
                  >
                    ↑ Back to top
                  </button>
                </div>

                <a
                  href={site.blog.url}
                  target="_blank"
                  rel="noreferrer"
                  className="v2-blog-preview"
                  tabIndex={isLightboxOpen ? -1 : 0}
                >
                  <FilmFrame>
                    <img
                      src={site.blog.image}
                      alt={`${site.blog.title} — ${site.blog.subtitle}`}
                      className="v2-plate__img"
                      loading="lazy"
                    />
                  </FilmFrame>
                  <div className="v2-plate__caption">
                    <span className="v2-plate__title">{site.blog.title}</span>
                    <span className="v2-plate__note">{site.blog.note} ↗</span>
                  </div>
                  <p className="v2-blog-preview__sub">{site.blog.subtitle}</p>
                </a>
              </div>
            </section>
          </main>

          {activeZone === 'hero' && (
            <div className="v2-alter-hud" aria-hidden={isLightboxOpen}>
              <button
                type="button"
                className={`v2-alter-btn${alterMode ? ' is-active' : ''}`}
                onClick={toggleAlter}
                aria-pressed={alterMode}
                tabIndex={isLightboxOpen ? -1 : 0}
              >
                <span className="v2-alter-btn__mark" aria-hidden="true" />
                <span>Alter</span>
              </button>
            </div>
          )}

          <div className="v2-bottom-hud" aria-hidden={isLightboxOpen}>
            <div className="v2-progress-rail" aria-hidden="true">
              <div ref={progressFillRef} className="v2-progress-fill" />
            </div>

            <nav className="v2-mobile-nav" aria-label="Mobile sections">
              <button
                type="button"
                className={`v2-link${activeZone === 'about' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('about')}
              >
                About
              </button>
              <button
                type="button"
                className={`v2-link${activeZone === 'work' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('work')}
              >
                Work
              </button>
              <button
                type="button"
                className={`v2-link${activeZone === 'contact' ? ' is-current' : ''}`}
                onClick={() => scrollToSection('contact')}
              >
                Contact
              </button>
            </nav>

            <span ref={scrollCueRef} className="v2-scroll-cue" aria-hidden="true">
              Scroll
            </span>
          </div>

          <ProjectLightbox
            project={activeLightboxProject}
            index={lightboxIdx ?? 0}
            total={projects.length}
            onClose={closeLightbox}
            onPrev={prevProject}
            onNext={nextProject}
          />

          <CertificateLightbox
            cert={activeCert}
            index={certIdx ?? 0}
            total={certificates.length}
            onClose={closeCert}
            onPrev={prevCert}
            onNext={nextCert}
          />
        </>
      )}
    </div>
  );
}
