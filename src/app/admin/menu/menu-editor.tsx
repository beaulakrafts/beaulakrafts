"use client";

import { useRef, useState, type FormEvent } from "react";
import {
  MAX_MENU_CHILDREN, MAX_MENU_ITEMS, MAX_VISIBLE_MENU_ITEMS, MENU_KINDS, MENU_LABEL_MAX, MENU_PAGES,
  type MenuContent, type MenuItem, type MenuKind,
} from "@/lib/menu-content";
import { Card } from "../_components/ui/card";
import { SaveBar } from "../_components/ui/save-bar";
import { StatusBadge } from "../_components/ui/status-badge";
import { Toast } from "../_components/ui/toast";

// shown: active with something for sale, so the shop lists it.
export type MenuCategory = { id: string; name: string; slug: string; shown: boolean };
type Path = { top: number; child?: number };
type Draft = { kind: MenuKind; target: string; label: string; place: string };

const EMPTY_DRAFT: Draft = { kind: "category", target: "", label: "", place: "top" };

export function MenuEditor({
  canEdit,
  categories,
  initial,
}: {
  canEdit: boolean;
  categories: MenuCategory[];
  initial: MenuContent;
}) {
  const [items, setItems] = useState(initial.items);
  const [saved, setSaved] = useState(initial.items);
  const [draft, setDraft] = useState<Draft>({ ...EMPTY_DRAFT, target: categories[0]?.id ?? "" });
  const [editing, setEditing] = useState<Path | null>(null);
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);

  const dirty = JSON.stringify(items) !== JSON.stringify(saved);
  const shownCount = items.filter((item) => !item.hidden).length;
  const byId = new Map(categories.map((category) => [category.id, category]));

  function defaultName(item: { kind: MenuKind; target: string }) {
    if (item.kind === "category") return byId.get(item.target)?.name ?? "Deleted category";
    if (item.kind === "page") return MENU_PAGES.find(({ id }) => id === item.target)?.label ?? "";
    return item.target;
  }
  const name = (item: MenuItem) => item.label || defaultName(item);
  function address(item: MenuItem) {
    if (item.kind === "category") {
      const category = byId.get(item.target);
      return category ? `/category/${category.slug}` : "";
    }
    if (item.kind === "page") return MENU_PAGES.find(({ id }) => id === item.target)?.href ?? "";
    return item.target;
  }

  function change(next: MenuItem[]) {
    setItems(next);
    setMessage("");
    setError("");
  }

  function listAt(next: MenuItem[], path: Path) {
    return path.child === undefined ? next : next[path.top].children;
  }

  function move(path: Path, step: -1 | 1) {
    const next = structuredClone(items);
    const list = listAt(next, path);
    const from = path.child ?? path.top;
    [list[from], list[from + step]] = [list[from + step], list[from]];
    change(next);
  }

  function toggleHidden(path: Path) {
    const next = structuredClone(items);
    const item = listAt(next, path)[path.child ?? path.top];
    item.hidden = !item.hidden;
    change(next);
  }

  function remove(path: Path) {
    const next = structuredClone(items);
    listAt(next, path).splice(path.child ?? path.top, 1);
    change(next);
    if (editing) cancelEdit();
  }

  function startEdit(path: Path) {
    const item = listAt(items, path)[path.child ?? path.top];
    setEditing(path);
    setFormError("");
    setDraft({
      kind: item.kind, target: item.target, label: item.label,
      place: path.child === undefined ? "top" : String(path.top),
    });
    form.current?.scrollIntoView({ block: "nearest" });
  }

  function cancelEdit() {
    setEditing(null);
    setFormError("");
    setDraft({ ...EMPTY_DRAFT, target: categories[0]?.id ?? "" });
  }

  function setKind(kind: MenuKind) {
    const target = kind === "category" ? categories[0]?.id ?? "" : kind === "page" ? "shop" : "";
    setDraft({ ...draft, kind, target });
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    const target = draft.target.trim();
    const label = draft.label.trim();
    if (!target) return setFormError(draft.kind === "link" ? "Type the link's address." : "Choose where it goes.");
    if (draft.kind === "link" && !/^(\/(?!\/)|https:\/\/)\S*$/.test(target)) {
      return setFormError("The address must start with / for a page on your shop, or https:// for another website.");
    }
    if (draft.kind === "link" && !label) return setFormError("Give your link a name.");

    const next = structuredClone(items);
    const original = editing ? listAt(next, editing)[editing.child ?? editing.top] : null;
    const parent = draft.place === "top" ? null : next[Number(draft.place)];
    const item: MenuItem = {
      kind: draft.kind, target, label, hidden: original?.hidden ?? false,
      children: parent ? [] : original?.children ?? [],
    };
    if (parent && original?.children.length) {
      return setFormError("An item with sub-items must stay at the top of the menu.");
    }

    let spot = -1;
    if (editing) {
      const sameList = parent ? editing.child !== undefined && editing.top === Number(draft.place)
        : editing.child === undefined;
      if (sameList) spot = editing.child ?? editing.top;
      listAt(next, editing).splice(editing.child ?? editing.top, 1);
    }
    const list = parent ? parent.children : next;
    const limit = parent ? MAX_MENU_CHILDREN : MAX_MENU_ITEMS;
    if (spot < 0 && list.length >= limit) {
      return setFormError(parent
        ? `An item can have at most ${MAX_MENU_CHILDREN} sub-items.`
        : `The menu can have at most ${MAX_MENU_ITEMS} items.`);
    }
    if (spot < 0) list.push(item);
    else list.splice(spot, 0, item);
    change(next);
    cancelEdit();
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch("/api/admin/content/menu", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const result = (await response.json()) as MenuContent & { error?: string };
      if (!response.ok) throw new Error(result.error || "The menu could not be saved.");
      setItems(result.items);
      setSaved(result.items);
      setMessage("Saved. The shop's menu has changed.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The menu could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  function row(item: MenuItem, path: Path, count: number) {
    const index = path.child ?? path.top;
    const category = item.kind === "category" ? byId.get(item.target) : null;
    const label = name(item);
    return (
      <div className="menu-editor-row">
        <div className="menu-editor-name">
          <strong>{label}</strong>
          <span className="ui-muted">
            {MENU_KINDS[item.kind]}
            {address(item) && ` · ${address(item)}`}
          </span>
          {(item.hidden || (item.kind === "category" && !category?.shown)) && (
            <span className="ui-badge-row">
              {item.hidden && <StatusBadge tone="neutral">Hidden</StatusBadge>}
              {item.kind === "category" && !category && <StatusBadge tone="critical">Category deleted</StatusBadge>}
              {category && !category.shown && <StatusBadge tone="warning">Not shown: nothing for sale</StatusBadge>}
            </span>
          )}
        </div>
        {canEdit && (
          <div className="ui-row-actions">
            <button aria-label={`Move ${label} up`} className="ui-button ui-button-small" disabled={busy || index === 0}
              onClick={() => move(path, -1)} type="button">Up</button>
            <button aria-label={`Move ${label} down`} className="ui-button ui-button-small"
              disabled={busy || index === count - 1} onClick={() => move(path, 1)} type="button">Down</button>
            <button aria-label={`Edit ${label}`} className="ui-button ui-button-small" disabled={busy}
              onClick={() => startEdit(path)} type="button">Edit</button>
            <button aria-label={`${item.hidden ? "Show" : "Hide"} ${label}`} className="ui-button ui-button-small"
              disabled={busy} onClick={() => toggleHidden(path)} type="button">{item.hidden ? "Show" : "Hide"}</button>
            <button aria-label={`Remove ${label}`} className="ui-button ui-button-small ui-button-critical"
              disabled={busy} onClick={() => remove(path)} type="button">Remove</button>
          </div>
        )}
      </div>
    );
  }

  const editedHasChildren = editing?.child === undefined && editing
    ? items[editing.top].children.length > 0 : false;

  return (
    <>
      <Card
        actions={<span className="ui-muted">{shownCount} of {MAX_VISIBLE_MENU_ITEMS} shown</span>}
        description={
          <>
            Categories with nothing for sale are left out of the shop on their own. On phones, Home, Our Story
            and Track Order are always added to the menu.
          </>
        }
        id="menu-items"
        title="Top menu"
      >
        <div>
          {items.length ? (
            <ol className="menu-editor-list">
              {items.map((item, top) => (
                <li key={top}>
                  {row(item, { top }, items.length)}
                  {item.children.length > 0 && (
                    <ol aria-label={`Sub-items of ${name(item)}`} className="menu-editor-list menu-editor-sub">
                      {item.children.map((child, index) => (
                        <li key={index}>
                          {row(child, { top, child: index }, item.children.length)}
                        </li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="ui-muted">The menu is empty. Add at least one item before saving.</p>
          )}
          {shownCount > MAX_VISIBLE_MENU_ITEMS && (
            <p className="settings-feedback settings-feedback-error" role="alert">
              Only {MAX_VISIBLE_MENU_ITEMS} items fit on one line. Hide or remove {shownCount - MAX_VISIBLE_MENU_ITEMS} before saving.
            </p>
          )}
          {error && <p className="settings-feedback settings-feedback-error" role="alert">{error}</p>}
          {canEdit && (
            <SaveBar
              message={busy ? "Saving…" : "Unsaved changes"}
              onDiscard={() => {
                setItems(saved);
                setError("");
                cancelEdit();
              }}
              onSave={() => void save()}
              saveLabel="Save menu"
              saving={busy}
              visible={dirty || busy}
            />
          )}
        </div>
      </Card>

      {canEdit && (
        <Card
          description={editing ? "Change it here, then save the menu." : "It's added to the end of the menu or of the item you choose."}
          id="menu-item-form"
          title={editing ? `Edit ${name(listAt(items, editing)[editing.child ?? editing.top])}` : "Add an item"}
        >
          <form className="settings-form" onSubmit={apply} ref={form}>
            <div className="settings-field">
              <label htmlFor="menu-kind">Type</label>
              <select id="menu-kind" onChange={(event) => setKind(event.target.value as MenuKind)} value={draft.kind}>
                {Object.entries(MENU_KINDS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
            <div className="settings-field">
              <label htmlFor="menu-target">
                {draft.kind === "category" ? "Category" : draft.kind === "page" ? "Page" : "Address"}
              </label>
              {draft.kind === "link" ? (
                <input
                  id="menu-target"
                  maxLength={200}
                  onChange={(event) => setDraft({ ...draft, target: event.target.value })}
                  placeholder="/shop or https://…"
                  value={draft.target}
                />
              ) : (
                <select
                  id="menu-target"
                  onChange={(event) => setDraft({ ...draft, target: event.target.value })}
                  value={draft.target}
                >
                  {draft.kind === "category"
                    ? categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}{category.shown ? "" : " (nothing for sale)"}
                      </option>
                    ))
                    : MENU_PAGES.map((page) => <option key={page.id} value={page.id}>{page.label}</option>)}
                </select>
              )}
            </div>
            <div className="settings-field">
              <label htmlFor="menu-label">Name in the menu</label>
              <input
                id="menu-label"
                maxLength={MENU_LABEL_MAX}
                onChange={(event) => setDraft({ ...draft, label: event.target.value })}
                placeholder={draft.kind === "link" ? "Required" : defaultName(draft) || "Its own name"}
                value={draft.label}
              />
              {draft.kind !== "link" && <p className="settings-note">Leave empty to use its own name.</p>}
            </div>
            <div className="settings-field">
              <label htmlFor="menu-place">Where</label>
              <select
                disabled={editedHasChildren}
                id="menu-place"
                onChange={(event) => setDraft({ ...draft, place: event.target.value })}
                value={draft.place}
              >
                <option value="top">In the menu itself</option>
                {items.map((item, top) => (editing?.child === undefined && editing?.top === top ? null : (
                  <option key={top} value={String(top)}>Under {name(item)}</option>
                )))}
              </select>
              {editedHasChildren && <p className="settings-note">It has sub-items, so it stays in the menu itself.</p>}
            </div>
            {formError && (
              <p className="settings-feedback settings-feedback-error settings-field-wide" role="alert">{formError}</p>
            )}
            <div className="ui-row-actions settings-field-wide">
              <button className="ui-button" disabled={busy} type="submit">
                {editing ? "Update item" : "Add item"}
              </button>
              {editing && <button className="ui-button" onClick={cancelEdit} type="button">Cancel</button>}
            </div>
          </form>
        </Card>
      )}
      <Toast message={message} onClose={() => setMessage("")} />
    </>
  );
}
