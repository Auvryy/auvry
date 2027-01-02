# Auvry — v2

Personal portfolio of **Andy Sarne** (`Auvry`), built as a monochrome 35mm darkroom reel and continuous downward web canvas.

## Highlights

- **Monochrome 3D film canister intro:** Hold to open the canister with shutter-click audio and watch discrete snap-cut frames zoom smoothly from bordered 35mm film into the full-bleed Hero (`Andy Sarne`).
- **Aspect-locked GPU Hero handoff:** Cell `0` of the film strip samples a live `16:9` GPU capture of the Hero composition, transitioning into the interactive view with zero stretching or double layers.
- **1:1 multi-layer darkroom canvas:** Every section locks 1:1 to a continuous monochrome darkroom surface composed of independent photographic artwork layers (eclipse, silver moon, botanical fern, torn paper strip, reeds, botanical print plate, glass shards, prism caustics, warped moiré, darkroom moth, and optical orb) with subtle depth parallax on hover.
- **Pinned sideways 35mm film-tape carousel:** Scrolling into Selected Work pins the stage and glides one continuous, uniform horizontal 35mm film strip (`01A`–`07A`) 1:1 sideways across the darkroom table before resuming smoothly downward into Contact.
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
