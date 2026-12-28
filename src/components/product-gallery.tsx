"use client";

import { ProtectedImage as Image } from "@/components/protected-image";
import { useEffect, useRef, useState } from "react";

const SIZES = "(max-width: 760px) 100vw, 52vw";

// A carousel: swipe, use the arrows, or tap a small photo.
export function ProductGallery({ name, photos }: { name: string; photos: { id: string; url: string; alt?: string }[] }) {
  const track = useRef<HTMLDivElement>(null);
  const settled = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [current, setCurrent] = useState(0);
  const count = photos.length;

  useEffect(() => () => clearTimeout(settled.current), []);

  function show(index: number) {
    const next = (index + count) % count;
    setCurrent(next);
    const strip = track.current;
    strip?.scrollTo({ left: next * strip.clientWidth });
  }

  // Waits for the slide to stop, so quick clicks on an arrow are all counted.
  function handleScroll() {
    clearTimeout(settled.current);
    settled.current = setTimeout(() => {
      const strip = track.current;
      if (strip) setCurrent(Math.round(strip.scrollLeft / strip.clientWidth));
    }, 120);
  }

  return (
    <div aria-label={`Photos of ${name}`} aria-roledescription="carousel" role="group">
      <div className="product-gallery-stage">
        <div
          aria-label={count > 1 ? `${name} photos, scroll sideways for more` : undefined}
          className="product-detail-gallery product-gallery-track"
          onScroll={handleScroll}
          ref={track}
          role={count > 1 ? "group" : undefined}
          tabIndex={count > 1 ? 0 : undefined}
        >
          {photos.map((photo, index) => (
            <div className="product-gallery-photo" key={photo.id}>
              <Image
                alt={photo.alt || (count > 1 ? `${name}, photo ${index + 1} of ${count}` : name)}
                fill
                loading={index === 0 ? "eager" : "lazy"}
                sizes={SIZES}
                src={photo.url}
              />
            </div>
          ))}
        </div>
        {count > 1 && (
          <>
            <button aria-label="Previous photo" className="product-gallery-arrow" onClick={() => show(current - 1)} type="button">
              <span aria-hidden="true">‹</span>
            </button>
            <button aria-label="Next photo" className="product-gallery-arrow product-gallery-arrow-next" onClick={() => show(current + 1)} type="button">
              <span aria-hidden="true">›</span>
            </button>
            <span aria-live="polite" className="product-gallery-count">{current + 1} / {count}</span>
          </>
        )}
      </div>
      {count > 1 && (
        <div className="product-gallery-thumbs">
          {photos.map((photo, index) => (
            <button
              aria-current={index === current || undefined}
              aria-label={`Show photo ${index + 1}`}
              key={photo.id}
              onClick={() => show(index)}
              type="button"
            >
              <Image alt="" fill sizes="72px" src={photo.url} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
