import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Engine, type DeskView, type InspectItem, type Layout, type PlaySource } from './engine/Engine';
import { Sound } from './engine/sound';
import type { FrameArt } from './engine/world';
import type { DeskItem } from './engine/desk';
import { about, contact, frames, projects, site } from './content';

type Phase = 'loading' | 'hold' | 'intro' | 'live';

const VIEWS: DeskView[] = ['board', 'desk', 'notes'];
const VIEW_NAME: Record<DeskView, string> = { board: 'Board', desk: 'Desk', notes: 'Notes' };
const MIN_BLACK = 600; // ms: the screen stays black at least this long, even from cache

const arts: FrameArt[] = frames.map((f) => {
  switch (f.kind) {
    case 'title':
      return { type: 'card', eyebrow: site.name, title: site.author };
    case 'project':
      return f.project.image ? { type: 'image', src: f.project.image } : { type: 'card', eyebrow: f.project.index, title: f.project.title };
    case 'about':
      return { type: 'card', title: about.title };
    case 'contact':
      return { type: 'card', title: 'Say hello.' };
  }
});

const frameName = (i: number) => {
  const f = frames[i];
  return f.kind === 'project' ? f.project.title : f.kind === 'title' ? site.author : f.kind === 'about' ? about.title : contact.title;
};

/** The introduction only counts once the file is really there (a dev server answers missing files with the page). */
async function findIntro(): Promise<string | undefined> {
  if (!site.introVideo) return undefined;
  try {
    const r = await fetch(site.introVideo, { method: 'HEAD' });
    return r.ok && (r.headers.get('content-type') ?? '').startsWith('video/') ? site.introVideo : undefined;
  } catch {
    return undefined;
  }
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const soundRef = useRef<Sound | null>(null);
  const tagRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLDivElement>(null);
  const openRef = useRef<number | null>(null);
  const inspectingRef = useRef<InspectItem | null>(null);
  const phaseRef = useRef<Phase>('loading');
  const [phase, setPhase] = useState<Phase>('loading');
  const [progress, setProgress] = useState(0);
  const [view, setView] = useState<DeskView>('desk');
  const tagTextRef = useRef<HTMLSpanElement>(null);
  const focusRef = useRef<number | null>(null);
  const touchRef = useRef<{ touch: boolean; before: string }>({ touch: false, before: '' });
  const [open, setOpen] = useState<number | null>(null); // the frame whose tape is out
  const [inspecting, setInspecting] = useState<InspectItem | null>(null);
  const [stage, setStage] = useState<'finding' | 'playing' | 'leaving'>('finding');
  const [layout, setLayout] = useState<Layout | null>(null);
  const [soundOn, setSoundOn] = useState(false); // heard right now, not just wanted
  const [hasIntro, setHasIntro] = useState(false);
  openRef.current = open;
  inspectingRef.current = inspecting;
  phaseRef.current = phase;

  useEffect(() => {
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sound = new Sound();
    soundRef.current = sound;
    // when sound becomes audible (a click, or a browser that already allows it), the intro film may be heard too
    sound.onChange = (audible) => {
      setSoundOn(audible);
      engineRef.current?.setVideoSound(audible);
    };
    setSoundOn(sound.audible);
    let disposed = false;
    let engine: Engine | null = null;
    const shown = performance.now();

    // the browser only lets a page make sound after the visitor clicks, taps or presses a key
    const unlock = () => {
      void sound.unlock();
      engineRef.current?.setVideoSound(sound.enabled);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchend', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    window.addEventListener('touchend', unlock);

    findIntro().then((introVideo) => {
      if (disposed) return;
      setHasIntro(Boolean(introVideo));
      const plays: PlaySource[] = frames.map((f) => {
        if (f.kind === 'title') return introVideo ? { kind: 'video', src: introVideo } : null;
        if (f.kind !== 'project') return null;
        if (f.project.video) return { kind: 'video', src: f.project.video };
        return f.project.image ? { kind: 'image', src: f.project.image } : null;
      });
      const items: DeskItem[] = [
        { frame: 0, title: site.author, line: introVideo ? 'Introduction' : site.name, art: arts[0] },
        ...projects.map((p, i) => ({ frame: i + 1, title: p.title, line: p.stack.slice(0, 2).join(' · '), art: arts[i + 1] })),
      ];
      engine = new Engine(canvasRef.current!, {
        reducedMotion,
        arts,
        cycle: projects.length,
        plays,
        desk: {
          items,
          notes: {
            projects: projects.map((p) => [p.title, p.note]),
            about: [site.line, ...about.body],
            contactLabel: site.github.replace(/^https?:\/\//, ''),
            contactHref: site.github,
          },
        },
        onOpened: () => {
          // where the picture is in the room right now: the page's screen lifts it out from there
          fromRectRef.current = engineRef.current?.deskPictureRect() ?? null;
          setStage('playing');
        },
        onDeskHit: () => {
          if (openRef.current !== null || phaseRef.current !== 'live') return;
          const label = hitLabelRef.current();
          document.body.classList.toggle('over-picture', label !== '');
          if (tagTextRef.current && label) tagTextRef.current.textContent = label;
        },
        introVideo,
        sound,
        onProgress: setProgress,
        onLayout: setLayout,
        onFrame: () => undefined,
        onIntroDone: () => {
          setPhase('live');
          sound.startMusic(`${import.meta.env.BASE_URL}sound/desk-music.mp3`); // the desk has its own quiet music
        },
        onHold: (p) => holdRef.current?.style.setProperty('--hold', p.toFixed(3)),
        onThreaded: () => setPhase('intro'),
      });
      engineRef.current = engine;
      engine.start();
      return Promise.all([engine.load(), sound.load([`${import.meta.env.BASE_URL}sound/click-1.wav`, `${import.meta.env.BASE_URL}sound/click-2.wav`])])
        .then(() => new Promise((r) => setTimeout(r, Math.max(0, MIN_BLACK - (performance.now() - shown)))))
        .then(() => {
          if (disposed || !engine) return;
          // the cassette waits; holding loads the film. The press is also what lets the browser play sound.
          void sound.unlock();
          setPhase('hold');
          engine.showCanister();
        });
    });

    return () => {
      disposed = true;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('touchend', unlock);
      engine?.dispose();
      sound.dispose();
      engineRef.current = null;
    };
  }, []);

  const look = (v: DeskView) => {
    if (openRef.current !== null || inspectingRef.current !== null || !engineRef.current?.onDesk) return;
    engineRef.current.setDeskView(v);
    setView(v);
  };
  const lookStep = (dir: number) => {
    const at = VIEWS.indexOf(engineRef.current?.deskView ?? 'desk');
    look(VIEWS[Math.max(0, Math.min(VIEWS.length - 1, at + dir))]);
  };
  const openInspect = (item: InspectItem) => {
    if (openRef.current !== null || !engineRef.current?.onDesk) return;
    if (engineRef.current.inspectDesk(item)) {
      setInspecting(item);
      document.body.classList.remove('over-picture');
    }
  };
  const closeInspect = () => {
    if (inspectingRef.current === null) return;
    engineRef.current?.inspectDesk(null);
    setInspecting(null);
    document.body.classList.remove('over-picture');
  };
  const isOpenable = (i: number) => frames[i]?.kind === 'project' || (frames[i]?.kind === 'title' && hasIntro);
  const channels = frames.map((_, i) => i).filter(isOpenable);
  const openFrame = (i: number, from: 'tape' | 'print' = 'tape') => {
    if (!isOpenable(i) || inspectingRef.current !== null) return;
    if (engineRef.current?.openDesk(i, from)) {
      setOpen(i);
      setStage('finding');
      document.body.classList.remove('over-picture');
    }
  };
  const close = () => {
    if (stage !== 'playing') return;
    setStage('leaving');
    engineRef.current?.setCovered(false);
    // the screen switches off like a set (0.45 s), then the room comes back as the camera pulls away
    window.setTimeout(() => engineRef.current?.closeDesk(), 450);
    window.setTimeout(() => setOpen(null), 1150);
  };
  // once the page has rolled in it covers the desk, which can stop drawing
  useEffect(() => {
    if (stage !== 'playing') return;
    const id = window.setTimeout(() => engineRef.current?.setCovered(true), 1400);
    return () => window.clearTimeout(id);
  }, [stage]);

  // the wheel and a swipe look up at the board or down at the notes, one stop per gesture
  useEffect(() => {
    let lastT = 0;
    let acc = 0;
    let lockUntil = 0;
    let dir = 0;
    const onWheel = (e: WheelEvent) => {
      if (openRef.current !== null && (e.target as Element).closest?.('.tape-view')) return; // the page scrolls
      e.preventDefault();
      if (phaseRef.current !== 'live' || openRef.current !== null || inspectingRef.current !== null) return;
      const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
      if (delta === 0) return;
      const t = performance.now();
      if (t - lastT > 220 || Math.sign(delta) !== dir) {
        acc = 0;
        dir = Math.sign(delta);
      }
      lastT = t;
      acc += delta;
      if (t < lockUntil || Math.abs(acc) < 30) return;
      lookStep(Math.sign(acc));
      acc = 0;
      lockUntil = t + 750;
    };
    let start: { x: number; y: number } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      if (openRef.current !== null || inspectingRef.current !== null || e.touches.length !== 1) return (start = null);
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!start || phaseRef.current !== 'live' || openRef.current !== null || inspectingRef.current !== null) return;
      const dy = start.y - e.changedTouches[0].clientY;
      const dx = start.x - e.changedTouches[0].clientX;
      start = null;
      if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx)) lookStep(Math.sign(dy));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  // holding loads the film: a mouse button, a finger, Space or Enter
  useEffect(() => {
    if (phase !== 'hold') return;
    const engine = engineRef.current;
    if (!engine) return;
    const down = (e: PointerEvent) => {
      if (e.button === 0) engine.hold(true);
    };
    const up = () => engine.hold(false);
    const keyDown = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      e.preventDefault();
      if (!e.repeat) engine.hold(true);
    };
    const keyUp = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') engine.hold(false);
    };
    const noMenu = (e: Event) => e.preventDefault(); // a long press must not open the menu on a phone
    window.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('contextmenu', noMenu);
    return () => {
      window.removeEventListener('pointerdown', down);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('contextmenu', noMenu);
      engine.hold(false);
    };
  }, [phase]);

  // keys: skip the intro; on the desk, look up and down, pick a cassette, open it, close it
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (phase === 'intro' && e.key === 'Escape') {
        e.preventDefault();
        engineRef.current?.skip();
        return;
      }
      if (phase !== 'live') return;
      if (open !== null) {
        if (e.key === 'Escape') close();
        return;
      }
      if (inspecting !== null) {
        if (e.key === 'Escape') closeInspect();
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && (e.target as Element).closest?.('button, a')) return;
      const engine = engineRef.current;
      if (!engine) return;
      if (['ArrowUp', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        lookStep(-1);
      } else if (['ArrowDown', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        lookStep(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        // walk along the cassettes; the viewer shows each one
        e.preventDefault();
        const ids = frames.map((_, i) => i).filter(isOpenable);
        const at = focusRef.current === null ? (e.key === 'ArrowRight' ? -1 : ids.length) : ids.indexOf(focusRef.current);
        const next = ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === 'ArrowRight' ? 1 : -1)))];
        focusRef.current = next;
        if (engine.deskView !== 'desk') look('desk');
        engine.deskFocus(next);
      } else if (e.key === 'Enter' && focusRef.current !== null) {
        e.preventDefault();
        openFrame(focusRef.current);
      } else if (e.key === 'Escape') {
        focusRef.current = null;
        engine.deskFocus(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const hitLabelRef = useRef<() => string>(() => '');
  const hitLabel = () => {
    const h = engineRef.current?.deskHit;
    if (inspectingRef.current !== null) return h?.kind === 'note' ? 'GitHub ↗' : '';
    if (!h) return '';
    if (h.kind === 'note') return 'GitHub ↗';
    if (h.kind === 'inspect') return h.item === 'notebook' ? 'Notebook · Read' : 'Sketch · Read';
    const f = frames[h.frame];
    const name = f?.kind === 'project' ? f.project.title : site.author;
    if (!isOpenable(h.frame)) return name;
    if (document.body.classList.contains('touching')) return `${name} · Tap again to play`;
    return `${name} · ${f?.kind === 'project' && !f.project.video ? 'Open' : 'Play'}`;
  };
  hitLabelRef.current = hitLabel;
  // the pointer: things on the desk light up under it; the tag says what a click does
  const onPointerMove = (e: React.PointerEvent) => {
    const engine = engineRef.current;
    if (!engine) return;
    // something picked up turns over under a drag
    const drag = dragRef.current;
    if (drag && inspectingRef.current !== null && (e.buttons & 1)) {
      engine.spinInspect(e.clientX - drag.x, e.clientY - drag.y);
      drag.moved += Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
    }
    engine.setPointer({ x: (e.clientX / window.innerWidth) * 2 - 1, y: -((e.clientY / window.innerHeight) * 2 - 1) });
    if (openRef.current !== null || phaseRef.current !== 'live') return;
    focusRef.current = null;
    document.body.classList.toggle('touching', e.pointerType === 'touch');
    const label = hitLabel();
    document.body.classList.toggle('over-picture', label !== '');
    if (tagTextRef.current && label) tagTextRef.current.textContent = label;
    // under a finger the tag would be hidden or run off the edge: on touch it sits low in the middle
    const touch = e.pointerType === 'touch';
    if (tagRef.current) tagRef.current.style.transform = touch ? `translate(${window.innerWidth / 2}px, ${window.innerHeight - 150}px)` : `translate(${e.clientX}px, ${e.clientY}px)`;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY, moved: 0 };
    // on a touch screen the first tap on a cassette shows it; the second opens it
    touchRef.current = { touch: e.pointerType === 'touch', before: hitLabel() };
    onPointerMove(e);
  };
  const onPointerLeave = (e: React.PointerEvent) => {
    // a finger "leaves" after every tap; what it tapped stays chosen, so a second tap can play it
    if (e.pointerType === 'touch') return;
    engineRef.current?.setPointer(null);
    document.body.classList.remove('over-picture');
  };
  const dragRef = useRef<{ x: number; y: number; moved: number } | null>(null);
  const fromRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const onStageClick = () => {
    const engine = engineRef.current;
    if (!engine || phase !== 'live' || open !== null) return;
    const h = engine.deskHit;
    if (inspecting !== null) {
      if ((dragRef.current?.moved ?? 0) > 6) return; // that was a turn, not a click
      if (h?.kind === 'note') window.open(h.href, '_blank', 'noopener');
      else if (!h) closeInspect();
      return;
    }
    if (!h) return;
    if (touchRef.current.touch && touchRef.current.before !== hitLabel()) return;
    if (h.kind === 'note') window.open(h.href, '_blank', 'noopener');
    else if (h.kind === 'inspect') openInspect(h.item);
    else openFrame(h.frame, h.kind === 'print' ? 'print' : 'tape');
  };

  const toggleSound = () => {
    const sound = soundRef.current;
    if (!sound) return;
    // blocked by the browser: this click is what lets it play, so turn it on rather than off
    if (sound.enabled && sound.locked) void sound.unlock();
    else sound.setEnabled(!sound.enabled);
    setSoundOn(sound.audible);
    engineRef.current?.setVideoSound(sound.enabled);
  };

  const live = phase === 'live';
  const vars = layout
    ? ({
        '--strip-top': `${layout.stripTop}px`,
        '--strip-bottom': `${layout.stripBottom}px`,
        '--frame-left': `${layout.frameLeft}px`,
        '--frame-w': `${layout.frameWidth}px`,
        '--piece-bottom': `${layout.pieceBottom}px`,
      } as CSSProperties)
    : undefined;

  return (
    <div className={`app ${layout?.narrow ? 'is-narrow' : ''}`} style={vars}>
      <canvas
        ref={canvasRef}
        className="stage"
        aria-hidden="true"
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerLeave={onPointerLeave}
        onClick={onStageClick}
      />
      <div ref={tagRef} className="cursor-tag mono" aria-hidden="true">
        <span ref={tagTextRef} />
      </div>

      {phase === 'loading' && (
        <div className="gate" role="status" aria-live="polite">
          <span className="mono faint">{`${Math.round(progress * 100)}%`}</span>
        </div>
      )}
      {phase === 'hold' && (
        <div ref={holdRef} className="hold" role="status">
          <p className="hold-line">Hold to load the film</p>
          <span className="hold-bar" aria-hidden="true" />
        </div>
      )}
      {phase === 'intro' && (
        <>
          <button className="mono skip" onClick={() => engineRef.current?.skip()}>
            Skip
          </button>
        </>
      )}

      <header className={`top ${live && open === null && inspecting === null ? 'is-in' : ''}`} aria-hidden={!live || inspecting !== null || undefined}>
        <button className="brand" onClick={() => look('desk')}>
          {site.name}
        </button>
        <nav className="links" aria-label="Sections">
          <button className={`mono tab ${view === 'board' ? 'is-current' : ''}`} onClick={() => look('board')}>
            Board
          </button>
          <button className={`mono tab ${view === 'desk' ? 'is-current' : ''}`} onClick={() => look('desk')}>
            Work
          </button>
          <button className={`mono tab ${view === 'notes' ? 'is-current' : ''}`} onClick={() => look('notes')}>
            About
          </button>
          <button className="mono tab" onClick={toggleSound} aria-pressed={soundOn}>
            {soundOn ? 'Sound on' : 'Sound off'}
          </button>
        </nav>
      </header>

      <h1 className="sr-only">
        {site.author} — {site.name}
      </h1>
      {/* the same things the desk holds, for a screen reader or the Tab key */}
      <nav className="sr-only" aria-label="Work">
        {frames.map((f, i) =>
          isOpenable(i) ? (
            <button key={i} onClick={() => openFrame(i)} tabIndex={live && open === null && inspecting === null ? 0 : -1}>
              {f.kind === 'project' ? `${f.project.title}: ${f.project.summary}` : `${site.author}: introduction`}
            </button>
          ) : null,
        )}
        <button onClick={() => openInspect('notebook')} tabIndex={live && open === null && inspecting === null ? 0 : -1}>
          Notebook: projects and about notes
        </button>
        <button onClick={() => openInspect('sheet')} tabIndex={live && open === null && inspecting === null ? 0 : -1}>
          Sketch: film workflow and site diagram
        </button>
        <a href={contact.links[0].href} target="_blank" rel="noreferrer" tabIndex={live && open === null && inspecting === null ? 0 : -1}>
          {contact.links[0].label}
        </a>
      </nav>

      {/* where else to look */}
      {live && open === null && inspecting === null && view !== 'board' && (
        <button className="mono look look-up" onClick={() => lookStep(-1)}>
          <span aria-hidden="true">↑</span> {VIEW_NAME[VIEWS[VIEWS.indexOf(view) - 1]]}
        </button>
      )}
      {live && open === null && inspecting === null && view !== 'notes' && (
        <button className="mono look look-down" onClick={() => lookStep(1)}>
          <span aria-hidden="true">↓</span> {VIEW_NAME[VIEWS[VIEWS.indexOf(view) + 1]]}
        </button>
      )}

      {inspecting !== null && open === null && <InspectHud item={inspecting} onClose={closeInspect} />}

      {open !== null && stage !== 'finding' && <TapeView frame={open} leaving={stage === 'leaving'} soundOn={soundOn} onEject={close} from={fromRectRef.current} channels={channels} onChannel={(f) => soundRef.current?.duckMusic(frames[f]?.kind === 'title')} />}
    </div>
  );
}

/**
 * The tape playing. Every tape is a channel on the same set: the screen stays put on one side while the
 * words of each channel scroll past on the other, and the screen turns over to whichever channel is
 * being read. It starts on the tape that went in and runs on through the rest, so nobody has to go back
 * to the rack for the next one. The screen begins as the whole view (where the camera ended up, in the
 * television or up against a print) and settles into its place; leaving, it grows back out.
 */
function TapeView({
  frame,
  leaving,
  soundOn,
  onEject,
  from,
  channels,
  onChannel,
}: {
  frame: number;
  leaving: boolean;
  soundOn: boolean;
  onEject: () => void;
  from: { x: number; y: number; w: number; h: number } | null;
  channels: number[];
  onChannel: (frame: number) => void;
}) {
  const ejectRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState(0);
  const at = Math.max(0, channels.indexOf(frame));
  const order = [...channels.slice(at), ...channels.slice(0, at)];
  const [current, setCurrent] = useState(frame);
  const [settled, setSettled] = useState(false);
  useEffect(() => ejectRef.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions), [frame]);
  useEffect(() => {
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);
  // the intro film talks; the music steps back while it is on
  useEffect(() => {
    onChannel(current);
    return () => onChannel(-1);
  }, [current]); // onChannel is a fresh function each render; only the channel matters
  // the channel is the one whose words fill the middle of the view
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setCurrent(Number((e.target as HTMLElement).dataset.frame));
      },
      { root, rootMargin: '-45% 0px -45% 0px' },
    );
    root.querySelectorAll('.channel').forEach((el) => seen.observe(el));
    return () => seen.disconnect();
  }, []);
  // on a phone the row of names is wider than the screen: keep the current one in it
  useEffect(() => {
    const nav = document.querySelector('.tv-names');
    const on = nav?.querySelector<HTMLElement>('.is-on');
    if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: on.offsetLeft - nav.clientWidth / 2 + on.offsetWidth / 2, behavior: 'smooth' });
  }, [current]);
  // only the channel on screen moves, and not until the screen has settled (until then it shows the still
  // the set was showing)
  const [rolling, setRolling] = useState<number[]>([]);
  useEffect(() => {
    screenRef.current?.querySelectorAll('video').forEach((v) => {
      if (settled && Number(v.dataset.frame) === current) void v.play().catch(() => undefined);
      else v.pause();
    });
  }, [current, settled]);
  // arriving, the screen is the picture in the room: it starts exactly where the set's picture (or the
  // print's) is in the view, looking as it does there, and lifts out of it into its place
  useLayoutEffect(() => {
    const el = screenRef.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setSettled(true);
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const r = el.getBoundingClientRect();
    const at = from ?? { x: 0, y: 0, w: 1, h: 1 };
    const start = { top: `${at.y * vh}px`, left: `${at.x * vw}px`, width: `${at.w * vw}px`, height: `${at.h * vh}px`, borderRadius: '3px', translate: '0 0' };
    const home = { top: `${r.top}px`, left: `${r.left}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: getComputedStyle(el).borderRadius, translate: '0 0' };
    const glass = 'sepia(0.3) saturate(0.85) brightness(1.05) contrast(0.92)';
    const a = el.animate(
      [
        { ...start, opacity: 0, filter: glass, boxShadow: 'none', offset: 0 },
        { ...start, opacity: 1, filter: glass, boxShadow: 'none', offset: 0.14, easing: 'cubic-bezier(0.55, 0, 0.2, 1)' },
        { ...home, opacity: 1, filter: 'none', offset: 1 },
      ],
      { duration: 1250 },
    );
    a.onfinish = () => setSettled(true);
    return () => a.cancel();
  }, []); // once, as the page arrives
  useLayoutEffect(() => {
    const el = screenRef.current;
    if (!leaving || !el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.animate(
      [
        { transform: 'none', filter: 'brightness(1)', opacity: 1 },
        { transform: 'scale(1, 0.006)', filter: 'brightness(4) saturate(0)', opacity: 1, offset: 0.5 },
        { transform: 'scale(0.004, 0.006)', filter: 'brightness(6) saturate(0)', opacity: 1, offset: 0.82 },
        { transform: 'scale(0, 0)', filter: 'brightness(6) saturate(0)', opacity: 0 },
      ],
      { duration: 450, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' },
    );
  }, [leaving]);
  const counter = `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const jump = (f: number) => scrollRef.current?.querySelector(`[data-frame="${f}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <section className={`tape-view ${leaving ? 'is-leaving' : ''}`} role="dialog" aria-label={frameName(frame)}>
      <div className="osd mono" aria-hidden="true">
        <span>PLAY ▶</span>
        <span>{counter}</span>
      </div>
      <button ref={ejectRef} className="mono link eject" onClick={onEject}>
        <span aria-hidden="true">⏏</span> Back to the desk
      </button>
      <nav className="tv-names mono" aria-label="Projects">
        {channels.map((f) => (
          <button key={f} className={f === current ? 'is-on' : ''} onClick={() => jump(f)} aria-current={f === current}>
            {frameName(f)}
          </button>
        ))}
      </nav>

      <div className="tv-screen" ref={screenRef} aria-hidden="true">
        {order.map((fr) => {
          const f = frames[fr];
          const on = fr === current ? ' is-on' : '';
          if (f.kind !== 'project') return site.introVideo ? <video key={fr} data-frame={fr} className={`tv-layer${on}`} src={site.introVideo} muted={!soundOn} loop playsInline preload="metadata" /> : <div key={fr} className={`tv-layer tv-card${on}`}>{site.author}</div>;
          if (f.project.video)
            return (
              <Fragment key={fr}>
                <video data-frame={fr} className={`tv-layer${on}`} src={f.project.video} muted loop playsInline preload="auto" onPlaying={() => setRolling((r) => (r.includes(fr) ? r : [...r, fr]))} />
                {f.project.image && <img className={`tv-layer tv-still${fr === current && !rolling.includes(fr) ? ' is-on' : ''}`} src={f.project.image} alt="" />}
              </Fragment>
            );
          return f.project.image ? <img key={fr} className={`tv-layer${on}`} src={f.project.image} alt="" loading={fr === frame ? 'eager' : 'lazy'} /> : <div key={fr} className={`tv-layer tv-card${on}`}>{f.project.title}</div>;
        })}
        <span className="tv-glass" />
      </div>


      <div className="tape-scroll" ref={scrollRef}>
        {order.map((fr) => {
          const f = frames[fr];
          return (
            <article key={fr} className="channel" data-frame={fr} aria-label={frameName(fr)}>
              {f.kind === 'project' ? (
                <>
                  <h2 className="title">{f.project.title}</h2>
                  <p className="body">{f.project.summary}</p>
                  <p className="body dim">{f.project.detail}</p>
                  <p className="mono stack">{f.project.stack.join(' · ')}</p>
                  {f.project.public && (
                    <a className="mono button" href={f.project.repo} target="_blank" rel="noreferrer">
                      View source <span aria-hidden="true">↗</span>
                    </a>
                  )}
                </>
              ) : (
                <>
                  <h2 className="title">{site.author}</h2>
                  <p className="body">{site.line}</p>
                </>
              )}
            </article>
          );
        })}
        <div className="tape-end">
          <p className="mono">■ END OF TAPES</p>
          <button className="mono button" onClick={onEject}>
            <span aria-hidden="true">⏏</span> Back to the desk
          </button>
        </div>
      </div>
    </section>
  );
}

/** Light-weight HUD while reading an item picked up off the desk. */
function InspectHud({ item, onClose }: { item: InspectItem; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => closeRef.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions), [item]);
  const label = item === 'notebook' ? 'NOTEBOOK' : 'SKETCH';

  return (
    <div className="inspect-hud" role="dialog" aria-label={item === 'notebook' ? 'Notebook' : 'Sketch sheet'}>
      <div className="osd mono" aria-hidden="true">
        <span>{label}</span>
      </div>
      <button ref={closeRef} className="mono link eject" onClick={onClose}>
        <span aria-hidden="true">×</span> Put back
      </button>
      <p className="inspect-hint mono" aria-hidden="true">
        Drag to turn it over · <span className="on-mouse">Esc</span>
        <span className="on-touch">Tap outside</span> to put back
      </p>
    </div>
  );
}
