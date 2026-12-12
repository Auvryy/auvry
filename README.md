# Auvry

Portfolio of Andy Sarne (Auvry), shown as a roll of 35 mm film.

The page opens on black while the roll loads. Then a 35 mm film cassette swings in
out of the dark under a lamp, with a short tongue of leader sticking out of it, and
the words "Hold to load the film". Holding the mouse button, a finger or Space draws
the leader out across the screen; letting go early lets it slide back. At a full hold
the film latches with a click, the camera follows it along as it is fed out (the
roll's own frames come out of the cassette behind the leader), and the roll takes
over mid-run in the same place and at the same speed. Nothing fades between them.
The roll then advances one frame at a time with a shutter click on each advance,
slowing like a camera wound by hand, so every project flashes past, until the title
frame lands. Then the camera pushes into that frame until your name fills the screen,
and the same picture turns out to be a print pinned to a cork board: the camera pulls
back off it, takes in the whole board, and comes down onto the desk below. One move,
no fade.

The desk is the site. Everything on it is modelled and lit by a desk lamp:

- **The tape rack.** A wooden rack of video tapes, one per project, each with a strip
  of masking tape on its end and the project's name written on it in pen. Touching a
  tape (the pointer over it) makes it give a little and slide part way out, and the
  television beside the rack flickers on with that project's picture and its channel
  number. Clicking draws the tape out, carries it to the television and pushes it in
  through the flap; the set comes on and the camera goes into the picture until it
  fills the screen, and the page plays.
- **The channels.** The page is every tape as a channel on the same set. The screen
  stays put on the right (at the top on a phone) while the words of each channel scroll
  past on the left; the screen dissolves to whichever channel is being read, and the names
  across the top jump to any of them. It starts on the tape that went in and runs on
  through the rest, so every project can be seen without going back to the rack. The
  screen starts exactly where the set's picture (or the print's) is in the view, holding
  the same still, and lifts out of it into its place while the room fades;
  leaving, it switches off like an old set (a bright line, then a dot), and the room fades
  back as the tape comes out of the dark television. Escape or
  "Back to the desk" ejects the tape. On a phone the first tap shows a tape, the second
  plays it; on a keyboard the left and right arrows walk along them.
- **The board,** above (scroll up, the up arrow, or "Board"): a print of every project,
  the name card, a strip of negative and an index card of the stack, all pinned.
  Clicking a print takes it down: it comes off its pins and up to you until its
  picture fills the view, and that project's channel plays.
- **The notes,** below (scroll down, the down arrow, or "About"): an open notebook with
  the projects and the about text in handwriting, a squared sheet with a pencil sketch
  of how this site works, and a sticky note with your GitHub on it, which opens it.
  The notebook and the sheet can be picked up to read; drag to turn them over, and let go
  to have them settle back facing you.

Every word on the desk comes from `content.ts`; the handwritten list uses each project's
`note` field.

## Your introduction film

`public/intro.mp4` is the introduction tape in the rack (the first one, with your name on it). The one
there now is a 22-second reel made only from this site's own material: your name, the line from
`content.ts` set as a collage, the five projects (each with its own treatment, xagy from its real
recording), and your GitHub, ending on a run-out. Its only sound is the shutter click on each cut.
Nothing in it is invented. To use a recording of yourself instead, replace the file; without the
file the title frame falls back to your name card.

Encode it once like this, for a fast start and a small file:

```bash
ffmpeg -i your-recording.mov -vf "scale=1280:-2" -c:v libx264 -crf 24 -preset slow \
  -c:a aac -b:a 128k -movflags +faststart public/intro.mp4
```

It plays with sound, since the hold has already let the browser play sound (unless
Sound is off).

## Why the hold

Browsers block all sound until the visitor clicks, taps or presses a key; Firefox,
Zen and Safari ask again on every visit. Pressing to load the film is that first
press, so the shutter clicks of the roll are heard in every browser, from the first
one on.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
npm run preview  # serve the build
```

Add `?debug` to expose `window.__engine`; `__engine.freezeIntro(2.5)` holds the
intro at 2.5 s for checking a moment of it.

## Stack

- Vite, React 19, TypeScript
- three.js (WebGL2), custom GLSL, no post-processing library
- Web Audio for the clicks and the music
- Geist Mono and Instrument Serif, self-hosted via Fontsource

## How it works

1. **The strip** (`world.ts`) is real 35 mm geometry in millimetres: 35 mm
   wide, a frame every 38 mm, a 36 x 24 mm picture, 8 perforations per frame
   and edge printing. It is wrapped around a wide drum, so the frames bend
   away on both sides. The strip stays still and its pictures slide along it;
   every picture comes from one atlas texture.
2. **The frames** (`stripFrag`) are printed faded: most of the colour is gone,
   blacks are lifted, the lens is soft and falls off at the corners, each
   frame is exposed a little differently, and a few caught a light leak. The
   film base is lit from behind by a lamp.
3. **The projection** (`compositeFrag`) adds the rest: defocus (all of it
   during the intro, the drum's edges afterwards), motion blur while the film
   runs, gate weave, lamp flicker, dust, the odd scratch, halation, grain
   refreshed 18 times a second, and the vignette. The collage and the glitch
   (sliced rows, colour records slipping apart, scan lines) happen here too.
4. **The timeline** (`Engine.ts`) runs black, slow fade, the intermittent pull
   down to frame 0, then the page. Moving between frames uses the same
   intermittent motion, with one click per frame passed.
5. **Taking a frame out** (`Engine.ts`, `updatePlayer`): a second mesh draws
   just that frame with the same film shader. The strip leaves a gap where it
   was, sinks back and darkens, and the piece arcs forward to a pose worked
   out from the screen size: beside the words on a wide screen, above them on
   a narrow one. Its picture then switches from the faded print to the clean
   video or panned screenshot.
6. **Staying fast**: the film picture renders at 3/4 scale (it is soft
   anyway) under full-scale grain. Blur uses 5 taps where the picture is sharp
   and 16 only where it is out of focus. The collage is skipped wherever the
   strip covers it. If frames still run slow, the render scale steps down by
   itself. Measured at 1920x1080 on an integrated Radeon Vega 11: 57–59 fps.

## Files

| File | What it holds |
| --- | --- |
| `src/content.ts` | All copy, and the order of frames on the roll. Edit text here. |
| `src/App.tsx` | Loading, top bar, captions, the small frames, input, the words beside an open frame. |
| `src/engine/Engine.ts` | Renderer, intro timeline, frame advance, taking a frame out, video, picking, layout, quality. |
| `src/engine/world.ts` | Frame atlas (screenshots and title cards), edge printing, strip geometry. |
| `src/engine/shaders.ts` | Strip shader and the projection / collage / glitch composite. |
| `src/engine/desk.ts` | The desk scene: board, tape rack, television, notes, lamp, the camera's moves. |
| `src/engine/sound.ts` | Loads and plays the shutter clicks and the music loop. |
| `public/projects/` | Project screenshots, and `xagy.mp4`. |
| `public/intro.mp4` | Your introduction film (add it; see above). |
| `public/sound/` | The two clicks and `desk-music.mp3`. |

## Music

On the desk a quiet loop plays: soft felt piano, Rhodes, upright bass and brushes, with a
little tape warmth, 109 seconds, cut so its end runs into its start. It fades in once the
desk is up, steps back while the introduction film is on, and stops with Sound off.
It was generated with ElevenLabs Music (instrumental), then trimmed into a loop and levelled
to -23 LUFS. **Licence:** tracks made on the ElevenLabs Free plan are for non-commercial use
only; on a paid plan they can be used commercially. Check the plan of the account it was
made on before using the site commercially, or replace the file.

## Credits

- `public/sound/click-1.wav`, `click-2.wav`: cut from "Holga shuttersound.ogg"
  by Doitashimashite, Wikimedia Commons, **public domain**. They were trimmed
  to the two clicks, high-passed, lightly de-noised and level-matched.
  Nothing is synthesised.
- `public/projects/xagy.mp4`: a real xagy session recorded on this machine
  (`~/Videos/Recordings/xagy_1.mp4`), from 0:05 to skip the recorder's popup,
  without sound. To give another project a recording, add `video` to it in
  `src/content.ts`.
- Project screenshots: BagooPH, SuriOS and xagy are from
  `~/Pictures/Screenshots`. Zeezty and snarx were captured from their
  repositories' current builds. Replace any of them freely.
- "AUVRY 200" on the film edge is this site's own marking, not a real film
  stock.

## Source links

A project only shows "View source" when `public: true` in `src/content.ts`.
All are false until you confirm which repositories are public.

## Next

- Add an email or other links to `contact.links` in `src/content.ts`.
