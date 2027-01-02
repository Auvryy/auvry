/** Resolve an asset inside public/, relative to the configured base path. */
const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`;

export interface FlashFrame {
  id: string;
  word: string;
  src: string;
  align: 'center' | 'left' | 'right';
  /** Vertical anchor fraction (0 = top, 1 = bottom) tuned to each frame's dark negative space. */
  yFrac: number;
}

export interface ProjectItem {
  id: string;
  frameCode: string;
  title: string;
  note: string;
  summary: string;
  detail: string;
  stack: string[];
  repo?: string;
  liveUrl?: string;
  blogUrl?: string;
  public: boolean;
  image: string;
  video?: string;
}

export type TechIconId =
  | 'typescript'
  | 'react'
  | 'laravel'
  | 'sveltekit'
  | 'flutter'
  | 'rust'
  | 'threejs'
  | 'postgresql'
  | 'docker';

export interface TechItem {
  id: TechIconId;
  label: string;
}

export type WorldLayerId =
  | 'heroEclipse'
  | 'heroMoon'
  | 'heroFern'
  | 'aboutTornStrip'
  | 'aboutReeds'
  | 'aboutLeafPlate'
  | 'workShards'
  | 'workPrism'
  | 'workMoire'
  | 'workMoth'
  | 'contactOpOrb';

export const worldLayerAssets: Record<WorldLayerId, string> = {
  heroEclipse: asset('layers/hero-eclipse.webp'),
  heroMoon: asset('layers/hero-moon.webp'),
  heroFern: asset('layers/hero-fern.webp'),
  aboutTornStrip: asset('layers/about-torn-strip.webp'),
  aboutReeds: asset('layers/about-reeds.webp'),
  aboutLeafPlate: asset('layers/about-leaf-plate.webp'),
  workShards: asset('layers/work-shards.webp'),
  workPrism: asset('layers/work-prism.webp'),
  workMoire: asset('layers/work-moire.webp'),
  workMoth: asset('layers/work-moth.webp'),
  contactOpOrb: asset('layers/contact-op-orb.webp'),
};

export const site = {
  author: 'Andy Sarne',
  name: 'Auvry',
  github: 'https://github.com/Auvryy',
  linkedin: 'https://linkedin.com/in/andy-sarne',
  email: 'mailto:sarneandy6@gmail.com',
  emailLabel: 'sarneandy6@gmail.com',
  bio: 'Full-stack engineer building web platforms, mobile apps, terminal tools, and interactive 3D interfaces — from Laravel and React to Flutter and Rust.',
  blog: {
    title: 'Sarne',
    subtitle: 'Personal Editorial Journal',
    note: 'blogs.auvry.me',
    url: 'https://blogs.auvry.me',
    image: asset('projects/blogs-preview.webp'),
  },
};

// Ordered in playback sequence: frame-01 exits the canister first, frame-10 leads into Hero ("Andy Sarne").
export const flashFrames: FlashFrame[] = [
  { id: 'frame-01', word: 'STILL', src: asset('frames/frame-01.jpg'), align: 'right', yFrac: 0.78 },
  { id: 'frame-02', word: 'LIGHT', src: asset('frames/frame-02.jpg'), align: 'center', yFrac: 0.17 },
  { id: 'frame-03', word: 'FORM', src: asset('frames/frame-03.jpg'), align: 'left', yFrac: 0.50 },
  { id: 'frame-04', word: 'CUT', src: asset('frames/frame-04.jpg'), align: 'left', yFrac: 0.22 },
  { id: 'frame-05', word: 'ECHO', src: asset('frames/frame-05.jpg'), align: 'center', yFrac: 0.15 },
  { id: 'frame-06', word: 'DRIFT', src: asset('frames/frame-06.jpg'), align: 'right', yFrac: 0.22 },
  { id: 'frame-07', word: 'SHADE', src: asset('frames/frame-07.jpg'), align: 'left', yFrac: 0.74 },
  { id: 'frame-08', word: 'GRAIN', src: asset('frames/frame-08.jpg'), align: 'right', yFrac: 0.48 },
  { id: 'frame-09', word: 'DEPTH', src: asset('frames/frame-09.jpg'), align: 'center', yFrac: 0.20 },
  { id: 'frame-10', word: 'FRAME', src: asset('frames/frame-10.jpg'), align: 'right', yFrac: 0.30 },
];

export const worldAsset = asset('frames/world-canvas.jpg');

export const techStack: TechItem[] = [
  { id: 'typescript', label: 'TypeScript' },
  { id: 'react', label: 'React' },
  { id: 'laravel', label: 'Laravel' },
  { id: 'sveltekit', label: 'SvelteKit' },
  { id: 'flutter', label: 'Flutter' },
  { id: 'rust', label: 'Rust' },
  { id: 'threejs', label: 'Three.js' },
  { id: 'postgresql', label: 'PostgreSQL' },
  { id: 'docker', label: 'Docker' },
];

export const projects: ProjectItem[] = [
  {
    id: 'formue',
    frameCode: '01A',
    title: 'Formue',
    note: 'UI design workbench',
    summary:
      'A web tool for dialing layouts, dual-mode color tokens, spacing density, and explicit design rules inside a live app sandbox.',
    detail:
      'Switch between 10 page templates, 16 visual looks, and 12 contrast-verified starter kits, then export clean design specs and CSS tokens directly into coding tools without an account.',
    stack: ['React', 'TypeScript', 'Vite', 'Tailwind CSS'],
    liveUrl: 'https://formue.dev',
    repo: 'https://github.com/Auvryy/formue',
    blogUrl: 'https://blogs.auvry.me/stories/formue-design-workbench/',
    public: true,
    image: asset('projects/formue.webp'),
  },
  {
    id: 'auvry-admin',
    frameCode: '02A',
    title: 'Auvry Admin',
    note: 'local project workspace',
    summary:
      'A quiet local-only dashboard for organizing web projects, screenshots, checklists, client notes, and encrypted records on one machine.',
    detail:
      'Built on React 19, Vite, and Node SQLite bound strictly to localhost with passphrase-locked AES-256-GCM vault encryption so internal project notes never leave the computer.',
    stack: ['React', 'TypeScript', 'Vite', 'Tailwind CSS', 'SQLite'],
    blogUrl: 'https://blogs.auvry.me/stories/auvry-admin-workspace/',
    public: false,
    image: asset('projects/auvry-admin.webp'),
  },
  {
    id: 'bagoo',
    frameCode: '03A',
    title: 'BagooPH',
    note: 'ecommerce + logistics',
    summary:
      'A Philippine ecommerce and parcel-logistics platform connecting buyers, sellers, riders, logistics companies, and platform admins.',
    detail:
      'Shopping, order preparation, recorded parcel handovers, and cash-on-delivery accounting in one system, with a web portal per role and Flutter apps for buyers, riders, and logistics.',
    stack: ['Laravel', 'React', 'TypeScript', 'Inertia.js', 'Flutter'],
    repo: 'https://github.com/Auvryy/BagooPH',
    blogUrl: 'https://blogs.auvry.me/stories/bagooph-marketplace/',
    public: false,
    image: asset('projects/bagoo.webp'),
  },
  {
    id: 'surios',
    frameCode: '04A',
    title: 'SuriOS',
    note: 'civic hazard map',
    summary:
      'A community platform for documenting local infrastructure issues, assessing visible evidence, and tracking public-sector responses.',
    detail:
      'Reports on roads, bridges, drainage, streetlights, and utilities, evidence-grounded severity assessment, a hazard map, and progress updates with budgets.',
    stack: ['SvelteKit', 'PostgreSQL', 'Drizzle', 'Leaflet', 'Docker'],
    repo: 'https://github.com/Auvryy/surios-ai',
    blogUrl: 'https://blogs.auvry.me/stories/surios-road-hazards/',
    public: false,
    image: asset('projects/surios.webp'),
  },
  {
    id: 'zeezty',
    frameCode: '05A',
    title: 'Zeezty',
    note: '3D showcase + POS',
    summary:
      'A web-based point of sale and 3D website for Zeezty, selling Chiffon Cake Frost and Cream Frost drinks.',
    detail:
      'Combines an interactive 3D cup landing experience with a Supabase-backed POS featuring PIN sign-in, live order queues, 58 mm cup stickers, and stock tracking.',
    stack: ['Next.js', 'React', 'TypeScript', 'Three.js', 'Tailwind CSS'],
    repo: 'https://github.com/Auvryy/zeezty',
    blogUrl: 'https://blogs.auvry.me/stories/zeezty-drink-shop/',
    public: false,
    image: asset('projects/zeezty.webp'),
  },
  {
    id: 'snarx',
    frameCode: '06A',
    title: 'snarx',
    note: 'MCP sandbox',
    summary:
      'A local-first MCP firewall, Linux sandbox, and flight recorder for AI coding agents.',
    detail:
      'Wraps untrusted MCP servers in a Bubblewrap and Landlock container with secrets scrubbed and no network by default, keeping a hash-chained, Ed25519-signed session log.',
    stack: ['TypeScript', 'Rust', 'Bubblewrap', 'Landlock'],
    repo: 'https://github.com/Auvryy/snarx',
    blogUrl: 'https://blogs.auvry.me/stories/snarx-mcp-sandbox/',
    public: false,
    image: asset('projects/snarx.webp'),
  },
  {
    id: 'xagy',
    frameCode: '07A',
    title: 'xagy',
    note: 'terminal UI',
    summary:
      'An alternative terminal UI for Antigravity CLI (agy) with side panels, a diff view, themes, and vim mode.',
    detail: 'A native terminal interface built on ratatui, crossterm, and tokio.',
    stack: ['Rust', 'ratatui', 'crossterm', 'tokio'],
    repo: 'https://github.com/Auvryy/xagy',
    blogUrl: 'https://blogs.auvry.me/stories/xagy-terminal-ui/',
    public: false,
    image: asset('projects/xagy.webp'),
    video: asset('projects/xagy.mp4'),
  },
];
