<div align="center">

# Auvry

**The portfolio of Andy Sarne, told as a roll of film and a desk of video tapes.**

[![Live](https://img.shields.io/badge/Live-portfolio.auvry.me-1b1b1b)](https://portfolio.auvry.me)
[![CI](https://github.com/Auvryy/auvry/actions/workflows/ci.yml/badge.svg)](https://github.com/Auvryy/auvry/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-c9a56a.svg)](LICENSE)
![three.js](https://img.shields.io/badge/three.js-r187-1b1b1b)
![React](https://img.shields.io/badge/React-19-1b1b1b)
![TypeScript](https://img.shields.io/badge/TypeScript-7-1b1b1b)

<img src="docs/desk.webp" alt="The desk: a rack of labelled video tapes beside a television" width="100%" />

</div>

## About

Hold to load a 35 mm film cassette, watch every project click past on the roll, and land on a
lamp-lit desk built in three.js. Each project is a video tape in a rack: touch one and the
television previews it, click it and the tape goes into the set, the camera follows it into the
picture, and the project plays as a channel you can scroll through.

<table>
  <tr>
    <td><img src="docs/board.webp" alt="The cork board of pinned prints" /></td>
    <td><img src="docs/channel.webp" alt="A project playing as a channel" /></td>
  </tr>
</table>

## Features

- **One continuous camera** from the film roll to the cork board to the desk. No page loads, no fades.
- **Tapes and channels**: tapes slide out under the pointer; the page lifts out of the television's picture.
- **A cork board** of prints that come off their pins and up to you.
- **Notes** to pick up and turn over by hand.
- **Real sound**: recorded shutter clicks and a quiet music loop. Nothing synthesised.
- **Custom GLSL**: film grain, halation, gate weave and defocus, with no post-processing library.
- **Phones too**: tap to preview, tap again to play, swipe to look around. Memory and quality adapt to the device.

## Quick start

```bash
git clone git@github.com:Auvryy/auvry.git
cd auvry
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server at `localhost:5173` |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the build |

Add `?debug` to the URL to expose `window.__engine`.

## Project structure

```text
src/
  content.ts        every word on the site, and the projects
  App.tsx           page, input, the channel view
  engine/
    Engine.ts       renderer, timeline, camera moves
    desk.ts         the desk scene: board, tape rack, television, notes
    world.ts        film strip geometry and frame atlas
    shaders.ts      film and projection shaders
    sound.ts        clicks and music
public/             screenshots, the intro film, sound
```

To change the projects, edit `src/content.ts`. A deeper write-up is in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).

## Deployment

Live at **[portfolio.auvry.me](https://portfolio.auvry.me)**.

Every push to `main` is type-checked, built, and automatically deployed to the Azure VM Docker stack by [Deploy to Azure VM](.github/workflows/deploy-vm.yml). [CI](.github/workflows/ci.yml) also validates pull requests.

To self-host with Docker (optionally behind a Cloudflare Tunnel), copy `.env.example` to `.env`, set `CLOUDFLARE_TUNNEL_TOKEN` if using the tunnel service, and start the stack:

```bash
docker compose up -d --build
```

To run only the static Nginx container without the tunnel:

```bash
docker compose up -d --build auvry
```

When using Cloudflare Tunnel, route your public hostname to `http://auvry:80`. To build under a subpath instead of `/`:

```bash
BASE_PATH=/auvry/ npm run build
```

## Credits

- Shutter clicks cut from "Holga shuttersound.ogg" by Doitashimashite, Wikimedia Commons, public domain.
- Background music generated with ElevenLabs Music. Tracks from the Free plan are for non-commercial use.
- Fonts: Instrument Serif, Geist Mono and Caveat, via Fontsource.

## License

The code is released under the [MIT License](LICENSE). The project screenshots, the introduction
film, the music and the written content are © Andy Sarne and are not covered by it.
