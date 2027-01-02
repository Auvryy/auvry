# Auvry — v2

Personal portfolio of **Andy Sarne** (`Auvry`), built as a monochrome 35mm darkroom reel and continuous downward web canvas.

## Highlights

- **Monochrome 3D film canister intro:** Hold to open the canister with shutter-click audio and watch discrete snap-cut frames zoom smoothly from bordered 35mm film into the full-bleed Hero (`Andy Sarne`).
- **Aspect-locked handoff:** Cell `0` of the film atlas crops an exact `16:9` world aperture matching the live Hero view on desktop and narrow mobile viewports with zero stretching.
- **Downward subtle-diagonal canvas:** Scrolls strictly downward through a tall monochrome darkroom mural with subtle counter-shifting optical circles driven by pointer movement.
- **35mm film-tape project plates:** All featured projects are framed inside perforated monochrome acetate borders with subtle muted color that develops richer on hover and lifts into an interactive viewer over the live grainy backdrop.
- **Contact & journal preview:** Includes direct email, GitHub, LinkedIn, and a clickable preview of [Sarne — Personal Editorial Journal](https://blogs.auvry.me).

## Stack

- React 19, TypeScript, Vite
- Three.js & custom GLSL shaders (`stripFrag`, `worldFrag`, `compositeFrag`)
- Web Audio shutter clicks
- Self-hosted `Instrument Serif` and `Geist Mono`

## Local Development

```bash
npm install
npm run dev
```

## Build & Preview

```bash
npm run build
npm run preview
```

## Deployment

Existing Docker (`Dockerfile`, `docker-compose.yml`, `nginx.conf`) and GitHub Actions workflows (`.github/workflows/`) remain ready for automated verification and deployment at `https://portfolio.auvry.me`.
