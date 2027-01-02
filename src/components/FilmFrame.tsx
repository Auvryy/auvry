import type { ReactNode } from 'react';

export interface FilmFrameProps {
  children: ReactNode;
  className?: string;
  /** Subtle rail density variant: 'card' for plates, 'viewer' for the open project stage. */
  variant?: 'card' | 'viewer';
}

/**
 * Minimal textured 35mm celluloid film housing — pure acetate grain & perforated sprocket rails,
 * zero repetitive border text clutter.
 */
export function FilmFrame({ children, className = '', variant = 'card' }: FilmFrameProps) {
  return (
    <div className={`v2-film v2-film--${variant} ${className}`.trim()}>
      <div className="v2-film__rail v2-film__rail--top" aria-hidden="true">
        <div className="v2-film__sprockets" />
      </div>

      <div className="v2-film__gate">{children}</div>

      <div className="v2-film__rail v2-film__rail--bottom" aria-hidden="true">
        <div className="v2-film__sprockets" />
      </div>
    </div>
  );
}
