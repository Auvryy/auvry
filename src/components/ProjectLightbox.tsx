import { useEffect, useRef } from 'react';
import type { ProjectItem } from '../content';
import { FilmFrame } from './FilmFrame';

export interface ProjectLightboxProps {
  project: ProjectItem | null;
  index: number;
  total: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function ProjectLightbox({
  project,
  index,
  total,
  onClose,
  onPrev,
  onNext,
}: ProjectLightboxProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!project) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    closeRef.current?.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNext();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [onClose, onNext, onPrev, project]);

  if (!project) return null;

  return (
    <div
      className="v2-lightbox"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lightbox-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-lightbox__top">
        <span className="v2-mono-quiet">
          {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')}
        </span>
        <button ref={closeRef} type="button" className="v2-link v2-link--strong" onClick={onClose}>
          Close
        </button>
      </div>

      <div key={project.id} className="v2-lightbox__body">
        <FilmFrame code={project.frameCode} variant="viewer" className="v2-lightbox__film">
          {project.video ? (
            <video
              key={project.id}
              src={project.video}
              poster={project.image}
              autoPlay
              loop
              muted
              controls
              playsInline
              className="v2-lightbox__img"
            />
          ) : (
            <img
              src={project.image}
              alt={`${project.title} screenshot`}
              className="v2-lightbox__img"
            />
          )}
        </FilmFrame>

        <div className="v2-lightbox__info">
          <p className="v2-mono-quiet">{project.note}</p>
          <h2 id="lightbox-title" className="v2-lightbox__title">
            {project.title}
          </h2>
          <p className="v2-lightbox__summary">{project.summary}</p>
          <p className="v2-lightbox__detail">{project.detail}</p>

          <ul className="v2-lightbox__stack" aria-label="Stack">
            {project.stack.map((item) => (
              <li key={item} className="v2-lightbox__stack-item">
                {item}
              </li>
            ))}
          </ul>

          <div className="v2-lightbox__meta">
            {project.liveUrl && (
              <a
                href={project.liveUrl}
                target="_blank"
                rel="noreferrer"
                className="v2-link v2-link--strong"
              >
                Live App ↗
              </a>
            )}
            {project.blogUrl && (
              <a
                href={project.blogUrl}
                target="_blank"
                rel="noreferrer"
                className="v2-link"
              >
                Read Note ↗
              </a>
            )}
            {project.public && project.repo ? (
              <a
                href={project.repo}
                target="_blank"
                rel="noreferrer"
                className="v2-link"
              >
                Source ↗
              </a>
            ) : (
              <span className="v2-mono-quiet">Private repository</span>
            )}
          </div>
        </div>
      </div>

      <div className="v2-lightbox__foot">
        <button type="button" className="v2-link" onClick={onPrev}>
          ← Prev
        </button>
        <button type="button" className="v2-link v2-link--mobile-close" onClick={onClose}>
          Close
        </button>
        <button type="button" className="v2-link" onClick={onNext}>
          Next →
        </button>
      </div>
    </div>
  );
}
