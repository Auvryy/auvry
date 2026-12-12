/** A file in public/, wherever the site is served from. */
const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`;

// Every line here is taken from the projects' own READMEs and stack docs.
// Edit freely — this file is the only place copy lives.

export interface Project {
  id: string;
  index: string;
  title: string;
  summary: string;
  detail: string;
  stack: string[];
  /** A few words for the handwritten list on the desk. */
  note: string;
  repo: string;
  /** Only show the source link once you have confirmed the repository is public. */
  public: boolean;
  /** Screenshot in /public/projects (webp, ~1200px wide). Shown on the project's card and in its detail view. */
  image?: string;
  /** A screen recording in /public/projects (mp4, no sound). Plays when the project is opened; without one the screenshot plays as a slow pan. */
  video?: string;
}

export const site = {
  /** The name on the title frame — the first page of the roll. */
  author: 'Andy Sarne',
  name: 'Auvry',
  line: 'Web platforms, mobile apps, terminal tools and simulations.',
  github: 'https://github.com/Auvryy',
  /**
   * Your introduction, played in the title frame right after the intro lands.
   * Put the file at /public/intro.mp4 (H.264, about 1280px wide, with faststart).
   * Until that file exists the title frame shows your name card instead.
   */
  introVideo: asset('intro.mp4'),
};

export const projects: Project[] = [
  {
    id: 'bagoo',
    index: '01',
    title: 'BagooPH',
    note: 'ecommerce + parcel logistics',
    summary:
      'A Philippine ecommerce and parcel-logistics platform connecting buyers, sellers, riders, logistics companies and platform admins.',
    detail:
      'Shopping, order preparation, recorded parcel handovers and cash-on-delivery accounting in one system, with a web portal per role and Flutter apps for buyers, riders and logistics.',
    stack: ['Laravel', 'React', 'TypeScript', 'Inertia.js', 'Flutter'],
    repo: 'https://github.com/Auvryy/BagooPH',
    public: false,
    image: asset('projects/bagoo.webp'),
  },
  {
    id: 'surios',
    index: '02',
    title: 'SuriOS',
    note: 'infrastructure reports, hazard map',
    summary:
      'A community platform for documenting local infrastructure issues, assessing visible evidence and tracking public-sector responses.',
    detail:
      'Reports on roads, bridges, drainage, streetlights and utilities, an evidence-grounded AI severity assessment, a hazard map, and government progress updates with budgets.',
    stack: ['SvelteKit', 'PostgreSQL', 'Drizzle', 'Leaflet', 'Gemini API', 'Docker'],
    repo: 'https://github.com/Auvryy/surios-ai',
    public: false,
    image: asset('projects/surios.webp'),
  },
  {
    id: 'zeezty',
    index: '03',
    title: 'Zeezty',
    note: '3D drink showcase + POS',
    summary:
      'A web-based point of sale and 3D website for Zeezty, a shop selling Chiffon Cake Frost and Cream Frost drinks.',
    detail:
      'Combines a three.js landing page where a line-drawn cup turns into a 3D cup and drops into ice with a Supabase-backed POS featuring PIN sign-in, live order queues, 58 mm cup stickers and stock tracking.',
    stack: ['Next.js', 'React', 'TypeScript', 'Three.js', 'Tailwind CSS', 'Supabase'],
    // screenshot: the current build of the repository
    repo: 'https://github.com/Auvryy/zeezty',
    public: false,
    image: asset('projects/zeezty.webp'),
  },
  {
    id: 'snarx',
    index: '04',
    title: 'snarx',
    note: 'MCP firewall + sandbox',
    summary: 'A local-first MCP firewall, Linux sandbox and flight recorder for AI coding agents.',
    detail:
      'Wraps untrusted MCP servers in a Bubblewrap and Landlock container with secrets scrubbed and no network by default, and keeps a hash-chained, Ed25519-signed record of each session.',
    stack: ['TypeScript', 'Rust', 'Bubblewrap', 'Landlock'],
    repo: 'https://github.com/Auvryy/snarx',
    public: false,
    image: asset('projects/snarx.webp'),
  },
  {
    id: 'xagy',
    index: '05',
    title: 'xagy',
    note: 'terminal UI for agy',
    summary:
      'An alternative terminal UI for Antigravity CLI (agy) with side panels, a diff view, themes and vim mode.',
    detail: 'A native terminal app built on ratatui, crossterm and tokio.',
    stack: ['Rust', 'ratatui', 'crossterm', 'tokio'],
    repo: 'https://github.com/Auvryy/xagy',
    public: false,
    image: asset('projects/xagy.webp'),
    // a real session in xagy, recorded on this machine
    video: asset('projects/xagy.mp4'),
  },
];

export const about = {
  title: 'About',
  body: [
    // Only facts taken from the projects on the roll. Replace with your own words when you are ready.
    'The work on this roll spans Laravel and React, SvelteKit, Flutter, Rust and TypeScript.',
  ],
};

export const contact = {
  title: 'Contact',
  links: [{ label: 'GitHub', href: site.github }],
};

/** One frame of the roll. The title is frame 0, then one per project, then about and contact. */
export type Frame =
  | { kind: 'title' }
  | { kind: 'project'; project: Project }
  | { kind: 'about' }
  | { kind: 'contact' };

export const frames: Frame[] = [
  { kind: 'title' },
  ...projects.map((project) => ({ kind: 'project' as const, project })),
  { kind: 'about' },
  { kind: 'contact' },
];
