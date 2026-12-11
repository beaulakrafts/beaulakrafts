"use client";

import { useMemo, useState, type FormEvent } from "react";
import type { FragranceRecord } from "@/lib/fragrance-catalog";

type StatusFilter = "all" | "active" | "inactive";

export function FragranceManagement({
  initialFragrances,
}: {
  initialFragrances: FragranceRecord[];
}) {
  const [fragrances, setFragrances] = useState(initialFragrances);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [busyId, setBusyId] = useState<string | "add" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const filteredFragrances = useMemo(() => {
    const query = search.trim().toLowerCase();
    return fragrances.filter((fragrance) => {
      const matchesSearch =
        !query || fragrance.name.toLowerCase().includes(query);
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "active" && fragrance.isActive) ||
        (statusFilter === "inactive" && !fragrance.isActive);
      return matchesSearch && matchesStatus;
    });
  }, [fragrances, search, statusFilter]);

  async function refreshFragrances() {
    const response = await fetch("/api/admin/fragrances", {
      cache: "no-store",
      method: "GET",
    });
    const result = (await response.json()) as
      | FragranceRecord[]
      | { error?: string };
    if (!response.ok) {
      throw new Error(
        "error" in result
          ? result.error || "Fragrances could not be loaded."
          : "Fragrances could not be loaded.",
      );
    }
    setFragrances(result as FragranceRecord[]);
  }

  async function addFragrance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyId) return;
    setMessage("");
    setError("");
    setBusyId("add");
    try {
      const response = await fetch("/api/admin/fragrances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The fragrance could not be added.");
      }
      await refreshFragrances();
      setName("");
      setMessage("Fragrance added successfully.");
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The fragrance could not be added.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function saveEdit(fragrance: FragranceRecord) {
    if (busyId) return;
    setMessage("");
    setError("");
    setBusyId(fragrance.id);
    try {
      const response = await fetch(`/api/admin/fragrances/${fragrance.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editingName,
          isActive: fragrance.isActive,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The fragrance could not be updated.");
      }
      await refreshFragrances();
      setEditingId(null);
      setEditingName("");
      setMessage("Fragrance updated successfully.");
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The fragrance could not be updated.",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function setStatus(fragrance: FragranceRecord, isActive: boolean) {
    if (busyId) return;
    if (
      !isActive &&
      !window.confirm(
        `Deactivate "${fragrance.name}"? It will remain assigned to existing products.`,
      )
    ) {
      return;
    }

    setMessage("");
    setError("");
    setBusyId(fragrance.id);
    try {
      const response = await fetch(`/api/admin/fragrances/${fragrance.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error || "The fragrance status could not be changed.");
      }
      await refreshFragrances();
      setMessage(
        isActive
          ? "Fragrance activated successfully."
          : "Fragrance deactivated successfully.",
      );
    } catch (mutationError) {
      setError(
        mutationError instanceof Error
          ? mutationError.message
          : "The fragrance status could not be changed.",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="fragrance-management">
      <header className="product-page-header">
        <div>
          <p className="admin-eyebrow">Catalogue</p>
          <h1>Fragrances</h1>
          <p>Manage names and availability for product fragrance selections.</p>
        </div>
      </header>

      {message && (
        <p className="fragrance-success" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="fragrance-error" role="alert">
          {error}
        </p>
      )}

      <section className="fragrance-add-panel" aria-labelledby="add-fragrance-title">
        <div>
          <h2 id="add-fragrance-title">Add fragrance</h2>
          <p>Create a new record for use in the Products fragrance selector.</p>
        </div>
        <form onSubmit={addFragrance}>
          <label htmlFor="new-fragrance-name">
            Fragrance name <span className="product-required">*</span>
          </label>
          <div className="fragrance-add-controls">
            <input
              id="new-fragrance-name"
              maxLength={100}
              onChange={(event) => setName(event.target.value)}
              placeholder="Enter a fragrance name"
              required
              value={name}
            />
            <button
              className="product-button product-button-primary"
              disabled={busyId !== null}
              type="submit"
            >
              {busyId === "add" ? "Adding…" : "Add fragrance"}
            </button>
          </div>
        </form>
      </section>

      <section className="fragrance-list-panel" aria-label="Fragrance list">
        <div className="fragrance-toolbar">
          <div className="fragrance-search">
            <label htmlFor="fragrance-search">Search fragrances</label>
            <input
              id="fragrance-search"
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name"
              type="search"
              value={search}
            />
          </div>
          <div className="fragrance-status-filter">
            <label htmlFor="fragrance-status-filter">Status</label>
            <select
              id="fragrance-status-filter"
              onChange={(event) =>
                setStatusFilter(event.target.value as StatusFilter)
              }
              value={statusFilter}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {filteredFragrances.length === 0 ? (
          <div className="fragrance-empty">
            <h2>{fragrances.length ? "No matching fragrances" : "No fragrances yet"}</h2>
            <p>
              {fragrances.length
                ? "Try another search term or clear the status filter."
                : "Add the first fragrance above. No sample records are preloaded."}
            </p>
          </div>
        ) : (
          <div className="fragrance-table-wrap">
            <table className="fragrance-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Status</th>
                  <th scope="col">Products</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredFragrances.map((fragrance) => (
                  <tr key={fragrance.id}>
                    <td>
                      {editingId === fragrance.id ? (
                        <form
                          className="fragrance-edit-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveEdit(fragrance);
                          }}
                        >
                          <label
                            className="fragrance-visually-hidden"
                            htmlFor={`edit-fragrance-${fragrance.id}`}
                          >
                            Fragrance name
                          </label>
                          <input
                            id={`edit-fragrance-${fragrance.id}`}
                            maxLength={100}
                            onChange={(event) =>
                              setEditingName(event.target.value)
                            }
                            required
                            value={editingName}
                          />
                          <button
                            className="fragrance-inline-button"
                            disabled={busyId !== null}
                            type="submit"
                          >
                            Save
                          </button>
                          <button
                            className="fragrance-inline-button fragrance-inline-button-muted"
                            onClick={() => {
                              setEditingId(null);
                              setEditingName("");
                            }}
                            type="button"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        fragrance.name
                      )}
                    </td>
                    <td>
                      <span
                        className={
                          fragrance.isActive
                            ? "fragrance-status fragrance-status-active"
                            : "fragrance-status fragrance-status-inactive"
                        }
                      >
                        {fragrance.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td>{fragrance.productCount}</td>
                    <td>
                      {editingId !== fragrance.id && (
                        <div className="fragrance-actions">
                          <button
                            className="fragrance-action-button"
                            onClick={() => {
                              setEditingId(fragrance.id);
                              setEditingName(fragrance.name);
                              setMessage("");
                              setError("");
                            }}
                            type="button"
                          >
                            Edit
                          </button>
                          <button
                            className="fragrance-action-button"
                            disabled={busyId !== null}
                            onClick={() =>
                              void setStatus(fragrance, !fragrance.isActive)
                            }
                            type="button"
                          >
                            {fragrance.isActive ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
