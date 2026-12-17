"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { LibraryImage } from "./library-image";

// Window for choosing saved photos while adding or editing a product.
export function ImagePicker({
  limit,
  usedIds,
  onChoose,
  onClose,
}: {
  limit: number;
  usedIds: string[];
  onChoose: (images: LibraryImage[]) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [images, setImages] = useState<LibraryImage[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [chosen, setChosen] = useState<LibraryImage[]>([]);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    const request = new AbortController();
    fetch("/api/admin/images", { signal: request.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        setImages(result);
      })
      .catch(() => {
        if (!request.signal.aborted) setError("Your photos could not be loaded. Close this window and try again.");
      });
    return () => request.abort();
  }, []);

  function toggle(image: LibraryImage) {
    setChosen((current) =>
      current.some(({ id }) => id === image.id)
        ? current.filter(({ id }) => id !== image.id)
        : current.length < limit
          ? [...current, image]
          : current,
    );
  }

  const words = search.trim().toLowerCase();
  const shown = (images ?? []).filter((image) => image.name.toLowerCase().includes(words));

  return (
    <dialog
      aria-labelledby="image-picker-title"
      className="photo-editor image-picker"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      ref={dialog}
    >
      <div className="photo-editor-heading">
        <h2 id="image-picker-title">Choose from Images</h2>
        <p>
          {chosen.length >= limit
            ? limit === 1 ? "Photo chosen. Choose it again to undo." : "This product has room for no more photos."
            : limit === 1 ? "Choose one photo." : `You can choose up to ${limit}. The first one you pick comes first.`}
        </p>
      </div>
      {images && images.length > 0 && (
        <div className="product-search-field">
          <label htmlFor="image-picker-search">Search photos</label>
          <input
            id="image-picker-search"
            onChange={(event) => setSearch(event.target.value)}
            type="search"
            value={search}
          />
        </div>
      )}
      {error ? (
        <p className="product-field-error" role="alert">{error}</p>
      ) : !images ? (
        <p role="status">Loading your photos…</p>
      ) : shown.length === 0 ? (
        <p>{images.length ? "No photos match that name." : "No photos yet. Upload some in the Images tab first."}</p>
      ) : (
        <ul className="image-grid image-picker-grid">
          {shown.map((image) => {
            const used = usedIds.includes(image.id);
            const position = chosen.findIndex(({ id }) => id === image.id) + 1;
            return (
              <li key={image.id}>
                <button
                  aria-pressed={position > 0}
                  className="image-choice"
                  disabled={used || (!position && chosen.length >= limit)}
                  onClick={() => toggle(image)}
                  type="button"
                >
                  <span className="image-tile-photo">
                    <Image alt="" fill sizes="160px" src={image.url} unoptimized />
                    {position > 0 && <span className="image-choice-number">{position}</span>}
                  </span>
                  <span className="image-tile-name">{image.name}</span>
                  {used && <span className="image-tile-use">Already added</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="photo-editor-actions">
        <button className="product-button product-button-secondary" onClick={onClose} type="button">
          Cancel
        </button>
        <button
          className="product-button product-button-primary"
          disabled={!chosen.length}
          onClick={() => onChoose(chosen)}
          type="button"
        >
          {chosen.length > 1 ? `Add ${chosen.length} photos` : "Add photo"}
        </button>
      </div>
    </dialog>
  );
}
