import { useEffect, useRef, useState } from 'react';
import type { CertificateItem } from '../content';

export interface CertificateLightboxProps {
  cert: CertificateItem | null;
  index: number;
  total: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function CertificateLightbox({
  cert,
  index,
  total,
  onClose,
  onPrev,
  onNext,
}: CertificateLightboxProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
  }, [cert?.id]);

  useEffect(() => {
    if (!cert) return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    closeRef.current?.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (zoomed) setZoomed(false);
        else onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        onNext();
      } else if (e.key === '+' || e.key === '=' || e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        setZoomed((z) => !z);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [cert, onClose, onNext, onPrev, zoomed]);

  if (!cert) return null;

  return (
    <div
      className="v2-lightbox v2-cert-lightbox"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cert-lightbox-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="v2-lightbox__top">
        <span className="v2-mono-quiet">
          {String(index + 1).padStart(2, '0')} / {String(total).padStart(2, '0')} · {cert.issuer}
        </span>
        <div className="v2-cert-lightbox__actions">
          <button
            type="button"
            className="v2-link"
            onClick={() => setZoomed((z) => !z)}
            aria-pressed={zoomed}
          >
            {zoomed ? 'Reset 1×' : 'Zoom 1.8×'}
          </button>
          <button ref={closeRef} type="button" className="v2-link v2-link--strong" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <div key={cert.id} className="v2-cert-lightbox__stage">
        <div className={`v2-cert-lightbox__viewport${zoomed ? ' is-zoomed' : ''}`}>
          <button
            type="button"
            className="v2-cert-lightbox__zoom-btn"
            onClick={() => setZoomed((z) => !z)}
            aria-label={zoomed ? 'Zoom out certificate' : 'Zoom in certificate'}
          >
            <img
              src={cert.image}
              alt={`${cert.title} — ${cert.issuer} certificate`}
              className={`v2-cert-lightbox__img${zoomed ? ' is-zoomed' : ''}`}
            />
          </button>
        </div>

        <div className="v2-cert-lightbox__caption">
          <h2 id="cert-lightbox-title" className="v2-cert-lightbox__title">
            {cert.title}
          </h2>
          <p className="v2-mono-quiet">
            {cert.issuer} · {cert.hours} · {cert.date} · {cert.code}
          </p>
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
