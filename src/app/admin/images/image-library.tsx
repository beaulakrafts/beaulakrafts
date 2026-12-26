"use client";

import Image from "next/image";
import { useRef, useState, type DragEvent, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { DEFAULT_PHOTO_EDIT, wholePhoto, type PhotoEdit } from "../products/photo-edit";
import { ProductPhotoEditor } from "../products/product-photo-editor";
import { shrinkProductImage } from "../products/shrink-product-image";
import { ConfirmModal } from "../_components/ui/confirm-modal";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";
import { Toast } from "../_components/ui/toast";
import type { LibraryImage } from "./library-image";

const MAX_FILE_SIZE = 25 * 1024 * 1024;

async function readResult<T>(response: Response, fallback: string): Promise<T> {
  const result = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? fallback);
  return result;
}

// Everywhere on the website that shows the photo: products first, then other places.
function usesOf(image: LibraryImage) {
  return [...image.products, ...(image.places ?? [])];
}

export function ImageLibrary({ initialImages, unprotected = 0 }: { initialImages: LibraryImage[]; unprotected?: number }) {
  const [images, setImages] = useState(initialImages);
  const [older, setOlder] = useState<{ left: number; running: boolean; error: string }>({
    left: unprotected,
    running: false,
    error: "",
  });

  // A one-time job for photos saved before 25 December, a few at a time.
  async function processOlderPhotos() {
    setOlder((current) => ({ ...current, running: true, error: "" }));
    try {
      for (let round = 0; round < 60; round += 1) {
        const result = await readResult<{ remaining: number; archived: number }>(
          await fetch("/api/admin/images/protect", { method: "POST" }),
          "The photos could not be processed. Please try again.",
        );
        setOlder((current) => ({ ...current, left: result.remaining }));
        if (result.remaining === 0 && result.archived === 0) break;
      }
      window.location.reload();
    } catch (error) {
      setOlder((current) => ({
        ...current,
        running: false,
        error: error instanceof Error ? error.message : "The photos could not be processed. Please try again.",
      }));
    }
  }
  const [search, setSearch] = useState("");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<LibraryImage | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ image: LibraryImage; file: File; start: PhotoEdit } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string; saving: boolean; error: string } | null>(null);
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

  function closeRename(id: string) {
    // The button is off until the box has closed, and cannot take the focus before then.
    flushSync(() => setRenaming(null));
    document.getElementById(`rename-${id}`)?.focus();
  }

  async function saveName(event: FormEvent, image: LibraryImage) {
    event.preventDefault();
    if (!renaming || renaming.saving) return;
    setRenaming({ ...renaming, saving: true, error: "" });
    setNotice("");
    setProblems([]);
    try {
      const { name } = await readResult<{ name: string }>(
        await fetch(`/api/admin/images/${image.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: renaming.name }),
        }),
        "The name could not be saved.",
      );
      setImages((current) => current.map((item) => (item.id === image.id ? { ...item, name } : item)));
      setNotice(`Photo renamed to "${name}".`);
      closeRename(image.id);
    } catch (error) {
      setRenaming({
        ...renaming,
        saving: false,
        error: error instanceof Error ? error.message : "The name could not be saved.",
      });
    }
  }

  async function openEditor(image: LibraryImage) {
    setOpeningId(image.id);
    setNotice("");
    setProblems([]);
    try {
      const response = await fetch(`/api/admin/images/${image.id}`, { cache: "no-store" });
      if (!response.ok) await readResult(response, "The photo could not be opened.");
      const photo = await response.blob();
      const file = new File([photo], image.name, { type: photo.type });
      // Nothing is cut off until you choose to crop.
      const bitmap = await createImageBitmap(file);
      const start = wholePhoto(bitmap, DEFAULT_PHOTO_EDIT);
      bitmap.close();
      setEditing({ image, file, start });
    } catch (error) {
      setProblems([error instanceof Error ? error.message : "The photo could not be opened."]);
    } finally {
      setOpeningId(null);
    }
  }

  // If this fails, the editor stays open and shows why, so no work is lost.
  async function saveEdit(image: LibraryImage, file: File) {
    const body = new FormData();
    body.set("image", await shrinkProductImage(file), image.name);
    const { url } = await readResult<{ url: string }>(
      await fetch(`/api/admin/images/${image.id}`, { method: "PUT", body }),
      "The photo could not be saved.",
    );
    setImages((current) => current.map((item) => (item.id === image.id ? { ...item, url } : item)));
    setEditing(null);
    setNotice(`"${image.name}" was updated.`);
  }

  const words = search.trim().toLowerCase();
  const shown = images.filter(
    (image) =>
      image.name.toLowerCase().includes(words) ||
      image.products.some((name) => name.toLowerCase().includes(words)),
  );

  return (
    <div className="product-management">
      {editing && (
        <ProductPhotoEditor
          applyLabel="Save photo"
          file={editing.file}
          initialEdit={editing.start}
          key={editing.image.id}
          note={usesOf(editing.image).length
            ? `Saving also changes this photo in: ${usesOf(editing.image).join(", ")}.`
            : undefined}
          onApply={(file) => saveEdit(editing.image, file)}
          onClose={() => setEditing(null)}
          onSkip={() => setEditing(null)}
          skipLabel="Cancel"
        />
      )}
      <PageHeader
        description="Upload your photos once, then choose them whenever you add a product."
        title="Images"
      />

      {older.left > 0 && (
        <section aria-label="Older photos" className="settings-banner">
          <p>
            {older.left === 1 ? "1 photo was" : `${older.left} photos were`} saved before photo protection.
            Processing makes their website copy at most 1600 pixels, as WebP, without GPS or camera
            details, and keeps the untouched file privately. Products keep their photos.
          </p>
          <button
            className="ui-button"
            disabled={older.running}
            onClick={() => void processOlderPhotos()}
            type="button"
          >
            {older.running ? `Processing… ${older.left} left` : "Process older photos"}
          </button>
          {older.running && <p>Keep this page open until it finishes.</p>}
          {older.error && <p role="alert">{older.error}</p>}
        </section>
      )}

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
        <label className="ui-button ui-button-primary product-file-button" htmlFor="library-upload">
          {progress ? `Uploading ${progress.done + 1} of ${progress.total}…` : "Upload photos"}
        </label>
        <p>{progress ? "Keep this page open until it finishes." : "or drag photos here. You can add many at once."}</p>
      </section>

      <Toast message={notice} onClose={() => setNotice("")} />
      <div aria-live="polite">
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
                {renaming?.id === image.id ? (
                  <form className="image-rename" onSubmit={(event) => saveName(event, image)}>
                    <input
                      aria-label={`New name for ${image.name}`}
                      autoFocus
                      maxLength={255}
                      onChange={(event) => setRenaming({ ...renaming, name: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && !renaming.saving) closeRename(image.id);
                      }}
                      readOnly={renaming.saving}
                      required
                      value={renaming.name}
                    />
                    {renaming.error && <p className="product-field-error" role="alert">{renaming.error}</p>}
                    <span className="image-tile-actions">
                      <button className="ui-button ui-button-small" disabled={renaming.saving} type="submit">
                        {renaming.saving ? "Saving…" : "Save name"}
                      </button>
                      <button
                        className="ui-button ui-button-small"
                        disabled={renaming.saving}
                        onClick={() => closeRename(image.id)}
                        type="button"
                      >
                        Cancel
                      </button>
                    </span>
                  </form>
                ) : (
                  <span className="image-tile-name" title={image.name}>{image.name}</span>
                )}
                <span className="image-tile-use">
                  {usesOf(image).length ? `Used in ${usesOf(image).join(", ")}` : "Not used yet"}
                </span>
                <span className="image-tile-actions">
                  <button
                    aria-label={`Edit ${image.name}`}
                    className="ui-button ui-button-small"
                    disabled={openingId !== null || deletingId !== null}
                    onClick={() => openEditor(image)}
                    type="button"
                  >
                    {openingId === image.id ? "Opening…" : "Edit"}
                  </button>
                  <button
                    aria-label={`Rename ${image.name}`}
                    className="ui-button ui-button-small"
                    disabled={openingId !== null || deletingId !== null || renaming !== null}
                    id={`rename-${image.id}`}
                    onClick={() => setRenaming({ id: image.id, name: image.name, saving: false, error: "" })}
                    type="button"
                  >
                    Rename
                  </button>
                  {usesOf(image).length === 0 && (
                    <button
                      aria-label={`Delete ${image.name}`}
                      className="ui-button ui-button-small ui-button-critical"
                      disabled={openingId !== null || deletingId !== null}
                      onClick={() => setConfirmDelete(image)}
                      type="button"
                    >
                      {deletingId === image.id ? "Deleting…" : "Delete"}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={images.length ? "No matching photos" : "No photos yet"}>
            {images.length ? "Try a different name." : "Upload your first photos above."}
          </EmptyState>
        )}
      </section>

      <ConfirmModal
        cancelLabel="Keep photo"
        confirmLabel="Delete photo"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          const image = confirmDelete;
          setConfirmDelete(null);
          if (image) void remove(image);
        }}
        open={confirmDelete !== null}
        title={`Delete "${confirmDelete?.name ?? ""}"?`}
      >
        This cannot be undone.
      </ConfirmModal>
    </div>
  );
}
