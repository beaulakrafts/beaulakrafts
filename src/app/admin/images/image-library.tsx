"use client";

import Image from "next/image";
import { useRef, useState, type DragEvent } from "react";
import { shrinkProductImage } from "../products/shrink-product-image";
import type { LibraryImage } from "./library-image";

const MAX_FILE_SIZE = 25 * 1024 * 1024;

async function readResult<T>(response: Response, fallback: string): Promise<T> {
  const result = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? fallback);
  return result;
}

export function ImageLibrary({ initialImages }: { initialImages: LibraryImage[] }) {
  const [images, setImages] = useState(initialImages);
  const [search, setSearch] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const uploading = useRef(false);

  // One at a time: small requests, and one bad photo does not stop the rest.
  async function upload(files: File[]) {
    if (uploading.current || !files.length) return;
    uploading.current = true;
    setNotice("");
    setProblems([]);
    const failed: string[] = [];
    for (const [index, file] of files.entries()) {
      setProgress({ done: index, total: files.length });
      try {
        if (file.size > MAX_FILE_SIZE) throw new Error("the photo must be 25 MB or less.");
        const body = new FormData();
        body.set("image", await shrinkProductImage(file), file.name);
        const image = await readResult<LibraryImage>(
          await fetch("/api/admin/images", { method: "POST", body }),
          "it could not be uploaded.",
        );
        setImages((current) => [image, ...current]);
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "it could not be uploaded."}`);
      }
    }
    const added = files.length - failed.length;
    setProgress(null);
    setProblems(failed);
    if (added) setNotice(added === 1 ? "1 photo added." : `${added} photos added.`);
    uploading.current = false;
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    setDragging(false);
    void upload(Array.from(event.dataTransfer.files));
  }

  async function remove(image: LibraryImage) {
    if (!window.confirm(`Delete "${image.name}"? This cannot be undone.`)) return;
    setDeletingId(image.id);
    setNotice("");
    setProblems([]);
    try {
      await readResult(
        await fetch(`/api/admin/images/${image.id}`, { method: "DELETE" }),
        "The photo could not be deleted.",
      );
      setImages((current) => current.filter(({ id }) => id !== image.id));
      setNotice(`"${image.name}" was deleted.`);
    } catch (error) {
      setProblems([error instanceof Error ? error.message : "The photo could not be deleted."]);
    } finally {
      setDeletingId(null);
    }
  }

  const words = search.trim().toLowerCase();
  const shown = images.filter(
    (image) =>
      image.name.toLowerCase().includes(words) ||
      image.products.some((name) => name.toLowerCase().includes(words)),
  );

  return (
    <div className="product-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Catalogue</p>
          <h1>Images</h1>
          <p>Upload your photos once, then choose them whenever you add a product.</p>
        </div>
      </header>

      <section
        aria-label="Upload photos"
        className={`image-drop${dragging ? " image-drop-active" : ""}`}
        onDragLeave={() => setDragging(false)}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDrop={handleDrop}
      >
        <input
          accept="image/avif,image/gif,image/jpeg,image/png,image/webp"
          className="product-file-input"
          disabled={progress !== null}
          id="library-upload"
          multiple
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            void upload(files);
          }}
          type="file"
        />
        <label className="product-button product-button-primary product-file-button" htmlFor="library-upload">
          {progress ? `Uploading ${progress.done + 1} of ${progress.total}…` : "Upload photos"}
        </label>
        <p>{progress ? "Keep this page open until it finishes." : "or drag photos here. You can add many at once."}</p>
      </section>

      <div aria-live="polite">
        {notice && <p className="settings-banner">{notice}</p>}
        {problems.length > 0 && (
          <div className="settings-banner settings-banner-error">
            {problems.map((problem) => <p key={problem}>{problem}</p>)}
          </div>
        )}
      </div>

      <section aria-label="Saved photos" className="product-list-panel image-library-panel">
        {images.length > 0 && (
          <div className="product-search-field">
            <label htmlFor="image-search">Search photos</label>
            <input
              id="image-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by photo or product name"
              type="search"
              value={search}
            />
          </div>
        )}
        {shown.length > 0 ? (
          <ul className="image-grid">
            {shown.map((image) => (
              <li className="image-tile" key={image.id}>
                <span className="image-tile-photo">
                  <Image alt="" fill sizes="200px" src={image.url} unoptimized />
                </span>
                <span className="image-tile-name" title={image.name}>{image.name}</span>
                <span className="image-tile-use">
                  {image.products.length ? `Used in ${image.products.join(", ")}` : "Not used yet"}
                </span>
                {image.products.length === 0 && (
                  <button
                    aria-label={`Delete ${image.name}`}
                    className="product-remove-image"
                    disabled={deletingId !== null}
                    onClick={() => remove(image)}
                    type="button"
                  >
                    {deletingId === image.id ? "Deleting…" : "Delete"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="product-empty-state product-empty-state-compact">
            <h2>{images.length ? "No matching photos" : "No photos yet"}</h2>
            <p>{images.length ? "Try a different name." : "Upload your first photos above."}</p>
          </div>
        )}
      </section>
    </div>
  );
}
