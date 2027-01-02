import { useCallback, useEffect, useRef, useState } from 'react';
import {
  flashFrames,
  projects,
  site,
  techStack,
  worldAsset,
  worldLayerAssets,
  type ProjectItem,
} from './content';
import { Sound } from './engine/sound';
import { V2Engine, type EnginePhase } from './engine/V2Engine';
import { TechIcon } from './components/TechIcons';
import { FilmFrame } from './components/FilmFrame';
import { ProjectLightbox } from './components/ProjectLightbox';

type ActiveZone = 'hero' | 'about' | 'work' | 'contact';

export default function App() {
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

  const [phase, setPhase] = useState<EnginePhase>('loading');
  const [loadPct, setLoadPct] = useState(0);
  const [soundOn, setSoundOn] = useState(false);
  const [holdingUi, setHoldingUi] = useState(false);
  const [nudgeHold, setNudgeHold] = useState(false);
  const [activeZone, setActiveZone] = useState<ActiveZone>('hero');
  const [activeFrameIdx, setActiveFrameIdx] = useState(0);
  const [isScrolled, setIsScrolled] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  phaseRef.current = phase;
  lightboxOpenRef.current = lightboxIdx !== null;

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
      __auvryV2?: { skip: () => void; replay: () => void; phase: () => EnginePhase };
    }).__auvryV2 = {
      skip: () => engine.skipIntro(),
      replay: () => engine.replay(),
      phase: () => phaseRef.current,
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

  // Exact 1:1 scroll lock: Down (Hero -> About) -> Sticky Sideways 35mm Film Strip -> Down (Contact)
  useEffect(() => {
    if (phase !== 'live') {
      engineRef.current?.setCameraPixels(0, 0);
      return;
    }

    const measureAndSync = () => {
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
        const workTopY = runway.offsetTop;
        const aboutCenterY = about.offsetTop + about.offsetHeight * 0.5 - window.innerHeight * 0.5;
        const contactCenterY =
          workTopY + (contact.offsetTop - (workTopY + maxShiftXRef.current)) + contact.offsetHeight * 0.5 - window.innerHeight * 0.5;
        engineRef.current?.setLayoutMetrics({
          aboutCenterY,
          workTopY,
          workShiftX: maxShiftXRef.current,
          contactCenterY,
        });
      }

      syncScroll();
    };

    const syncScroll = () => {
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
      setIsScrolled(y > 40);

      const runwayTop = runway?.offsetTop ?? window.innerHeight * 2;
      const maxShift = maxShiftXRef.current;
      const runwayEnd = runwayTop + maxShift;

      let camX = 0;
      let camY = y;
      let stripShift = 0;

      if (y <= runwayTop) {
        stripShift = 0;
        camX = 0;
        camY = y;
      } else if (y < runwayEnd) {
        stripShift = y - runwayTop;
        camX = stripShift;
        camY = runwayTop;
      } else {
        stripShift = maxShift;
        camX = maxShift;
        camY = runwayTop + (y - runwayEnd);
      }

      if (track) {
        track.style.transform = `translate3d(${(-stripShift).toFixed(1)}px, 0, 0)`;
      }
      engineRef.current?.setCameraPixels(camX, camY);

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

    const rafId = requestAnimationFrame(measureAndSync);
    window.addEventListener('scroll', syncScroll, { passive: true });
    window.addEventListener('resize', measureAndSync, { passive: true });

    const ro = new ResizeObserver(measureAndSync);
    if (stripTrackRef.current) ro.observe(stripTrackRef.current);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('scroll', syncScroll);
      window.removeEventListener('resize', measureAndSync);
    };
  }, [phase]);

  const scrollToSection = useCallback((zone: ActiveZone) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduced ? 'auto' : 'smooth';
    soundRef.current?.click(0.45, 0, 1);
    if (zone === 'hero') {
      window.scrollTo({ top: 0, behavior });
      return;
    }
    const target =
      zone === 'about'
        ? aboutRef.current
        : zone === 'work'
          ? workRunwayRef.current
          : contactRef.current;
    if (target) {
      window.scrollTo({ top: target.offsetTop, behavior });
    }
  }, []);

  const stepFilmStrip = useCallback((delta: number) => {
    const runway = workRunwayRef.current;
    if (!runway || maxShiftXRef.current <= 0) return;
    const nextIdx = Math.max(0, Math.min(projects.length - 1, activeFrameIdx + delta));
    const targetShift = (nextIdx / Math.max(1, projects.length - 1)) * maxShiftXRef.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    soundRef.current?.click(0.48, 0, delta > 0 ? 0 : 1);
    window.scrollTo({
      top: Math.round(runway.offsetTop + targetShift),
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [activeFrameIdx]);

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

  const handleReplay = useCallback(() => {
    void soundRef.current?.unlock();
    setLightboxIdx(null);
    window.scrollTo({ top: 0, behavior: 'auto' });
    engineRef.current?.replay();
  }, []);

  const openProject = useCallback((project: ProjectItem) => {
    const idx = projects.findIndex((p) => p.id === project.id);
    if (idx >= 0) {
      void soundRef.current?.unlock();
      soundRef.current?.click(0.62, 0, 0);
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
      if (e.key === 'Escape' && phase !== 'live' && phase !== 'loading') {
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
  const isLightboxOpen = activeLightboxProject !== null;

  return (
    <div className={`v2-app phase-${phase}${isLightboxOpen ? ' has-lightbox' : ''}`}>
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
            {/* 1. Full-viewport Hero ("Andy Sarne" + separated eclipse, moon, and fern) */}
            <div className="v2-hero-spacer" aria-hidden="true" />

            {/* 2. About & Stack — locked 1:1 to darkroom background (torn strip, reeds, leaf print) */}
            <section ref={aboutRef} id="about" className="v2-section v2-section--about" aria-label="About and stack">
              <div className="v2-about">
                <h2 className="v2-section-title">About</h2>
                <p className="v2-bio">{site.bio}</p>

                <ul className="v2-stack" aria-label="Technology stack">
                  {techStack.map((tech) => (
                    <li key={tech.id} className="v2-stack__item">
                      <TechIcon id={tech.id} />
                      <span>{tech.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* 3. Selected Work — pins on screen & scrolls SIDEWAYS as one continuous 35mm camera tape */}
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

                {/* Continuous unbroken horizontal 35mm camera-tape carousel */}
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
                            <div className="v2-strip-cell__meta" aria-hidden="true">
                              <span>AUVRY 400</span>
                              <span className="v2-film__ticks" />
                              <span>{project.frameCode}</span>
                            </div>

                            <div className="v2-strip-cell__gate">
                              <img
                                src={project.image}
                                alt={`${project.title} screenshot`}
                                className={`v2-plate__img${project.id === 'snarx' ? ' v2-plate__img--contain' : ''}`}
                              />
                            </div>

                            <div className="v2-strip-cell__meta v2-strip-cell__meta--bottom" aria-hidden="true">
                              <span>{project.frameCode}</span>
                              <span>MONO · 35MM</span>
                            </div>
                          </button>
                        ))}
                      </div>

                      <div className="v2-strip-rail v2-strip-rail--bottom" aria-hidden="true">
                        <div className="v2-film__sprockets" />
                      </div>
                    </div>

                    {/* Uniform captions locked directly under each 35mm frame */}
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

            {/* 4. Contact & Clickable Blog Preview — resumes strictly downward 1:1 after the tape ends */}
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
                  <FilmFrame code="BLOG" label="SARNE JOURNAL">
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
        </>
      )}
    </div>
  );
}
