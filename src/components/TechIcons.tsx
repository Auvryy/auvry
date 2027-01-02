import type { TechIconId } from '../content';

/** Minimal monochrome 1.5px-stroke geometric icons (zero third-party brand logos/colors). */
export function TechIcon({ id }: { id: TechIconId }) {
  const props = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
  };

  switch (id) {
    case 'typescript':
      return (
        <svg {...props}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M8.5 10h4M10.5 10v6M15.5 11.5a1.5 1.5 0 0 0-1.5-1.2c-.8 0-1.5.5-1.5 1.3s.7 1.1 1.6 1.4c1 .3 1.7.7 1.7 1.6s-.7 1.4-1.7 1.4a1.6 1.6 0 0 1-1.6-1.2" />
        </svg>
      );
    case 'react':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="1.8" />
          <ellipse cx="12" cy="12" rx="9" ry="3.8" />
          <ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(60 12 12)" />
          <ellipse cx="12" cy="12" rx="9" ry="3.8" transform="rotate(-60 12 12)" />
        </svg>
      );
    case 'laravel':
      return (
        <svg {...props}>
          <path d="M5 7.5 9 5l4 2.5v5L9 15l-4-2.5z" />
          <path d="M13 12.5 17 10l4 2.5v4.5L17 19.5l-4-2.5z" />
          <path d="M9 15v4M13 10.5l4-2.5" />
        </svg>
      );
    case 'sveltekit':
      return (
        <svg {...props}>
          <path d="M16.5 6.8a3.8 3.8 0 0 0-5.1-1l-4 2.6a3.5 3.5 0 0 0 .9 6.3 3.4 3.4 0 0 0-.9 3.1 3.7 3.7 0 0 0 5.3 2.5l4.1-2.6a3.5 3.5 0 0 0-.9-6.3 3.3 3.3 0 0 0 .6-4.6Z" />
        </svg>
      );
    case 'flutter':
      return (
        <svg {...props}>
          <path d="M6 12.5 13.5 5h4.5L8.25 14.75z" />
          <path d="M10.5 17 14 13.5h4.5L12.75 19.25 18 20h-4.5z" />
        </svg>
      );
    case 'rust':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" />
        </svg>
      );
    case 'threejs':
      return (
        <svg {...props}>
          <path d="M12 3.5 20 8v8l-8 4.5L4 16V8z" />
          <path d="M12 12 20 8M12 12 4 8M12 12v8.5" />
        </svg>
      );
    case 'postgresql':
      return (
        <svg {...props}>
          <ellipse cx="12" cy="6.5" rx="7" ry="2.8" />
          <path d="M5 6.5v5.5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6.5" />
          <path d="M5 12v5.5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V12" />
        </svg>
      );
    case 'docker':
      return (
        <svg {...props}>
          <rect x="4" y="10" width="3.5" height="3" />
          <rect x="8.2" y="10" width="3.5" height="3" />
          <rect x="12.4" y="10" width="3.5" height="3" />
          <rect x="8.2" y="6.3" width="3.5" height="3" />
          <path d="M3 13.8h15.5c-.4 3.4-2.8 5.2-6.8 5.2-4.6 0-7.7-1.9-8.7-5.2Z" />
        </svg>
      );
  }
}
