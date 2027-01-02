import type { ReactNode } from 'react';

export interface FilmFrameProps {
  code: string;
  label?: string;
  children: ReactNode;
  className?: string;
  /** Subtle rail density variant: 'card' for grid plates, 'viewer' for the open project stage. */
  variant?: 'card' | 'viewer';
}

/**
 * Monochrome 35mm camera-border tape housing with perforated top & bottom sprocket rails
 * (transparent cutouts let the live grainy darkroom canvas show softly through).
 */
export function FilmFrame({
  code,
  label = 'AUVRY 400',
  children,
  className = '',
  variant = 'card',
}: FilmFrameProps) {
  return (
    <div className={`v2-film v2-film--${variant} ${className}`.trim()}>
      <div className="v2-film__rail v2-film__rail--top" aria-hidden="true">
        <div className="v2-film__sprockets" />
        <div className="v2-film__edge-text">
          <span>{label}</span>
          <span className="v2-film__ticks" />
          <span>{code}</span>
        </div>
      </div>

      <div className="v2-film__gate">{children}</div>

      <div className="v2-film__rail v2-film__rail--bottom" aria-hidden="true">
        <div className="v2-film__edge-text">
          <span>{code}</span>
          <span>MONO · 35MM</span>
        </div>
        <div className="v2-film__sprockets" />
      </div>
    </div>
  );
}
