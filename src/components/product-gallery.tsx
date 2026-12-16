"use client";

import Image from "next/image";
import { useRef, useState } from "react";

const SIZES = "(max-width: 760px) 100vw, 52vw";

// Swipe on a phone, or tap a small photo to see it large.
export function ProductGallery({ name, photos }: { name: string; photos: { id: string; url: string }[] }) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  function show(index: number) {
    setCurrent(index);
    const strip = track.current;
    strip?.scrollTo({ left: index * strip.clientWidth });
  }

  return (
    <div>
      <div
        className="product-detail-gallery product-gallery-track"
        onScroll={(event) => {
          const strip = event.currentTarget;
          setCurrent(Math.round(strip.scrollLeft / strip.clientWidth));
        }}
        ref={track}
      >
        {photos.map((photo, index) => (
          <div className="product-gallery-photo" key={photo.id}>
            <Image
              alt={photos.length > 1 ? `${name}, photo ${index + 1} of ${photos.length}` : name}
              fill
              loading={index === 0 ? "eager" : "lazy"}
              sizes={SIZES}
              src={photo.url}
              unoptimized
            />
          </div>
        ))}
      </div>
      {photos.length > 1 && (
        <div className="product-gallery-thumbs">
          {photos.map((photo, index) => (
            <button
              aria-current={index === current || undefined}
              aria-label={`Show photo ${index + 1}`}
              key={photo.id}
              onClick={() => show(index)}
              type="button"
            >
              <Image alt="" fill sizes="72px" src={photo.url} unoptimized />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
