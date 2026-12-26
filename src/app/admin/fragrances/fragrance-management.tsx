"use client";

import { useMemo, useState, type FormEvent } from "react";
import type { FragranceRecord } from "@/lib/fragrance-catalog";
import { Card } from "../_components/ui/card";
import { ConfirmModal } from "../_components/ui/confirm-modal";
import { DataTable } from "../_components/ui/data-table";
import { EmptyState } from "../_components/ui/empty-state";
import { PageHeader } from "../_components/ui/page-header";
import { StatusBadge } from "../_components/ui/status-badge";
import { Toast } from "../_components/ui/toast";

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
  const [deactivating, setDeactivating] = useState<FragranceRecord | null>(null);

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

  function startEdit(fragrance: FragranceRecord) {
    setEditingId(fragrance.id);
    setEditingName(fragrance.name);
    setMessage("");
    setError("");
  }

  return (
    <div className="fragrance-management">
      <PageHeader
        description="Manage names and availability for product fragrance selections."
        title="Fragrances"
      />

      {error && (
        <p className="settings-banner settings-banner-error" role="alert">
          {error}
        </p>
      )}
      <Toast message={message} onClose={() => setMessage("")} />

      <Card
        description="Create a new record for use in the Products fragrance selector."
        id="add-fragrance"
        title="Add fragrance"
      >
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
              className="ui-button ui-button-primary"
              disabled={busyId !== null}
              type="submit"
            >
              {busyId === "add" ? "Adding…" : "Add fragrance"}
            </button>
          </div>
        </form>
      </Card>

      <Card id="fragrance-list" title="All fragrances">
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

        <DataTable
          columns={[
            {
              key: "name",
              header: "Name",
              cell: (fragrance) =>
                editingId === fragrance.id ? (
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
                      onChange={(event) => setEditingName(event.target.value)}
                      required
                      value={editingName}
                    />
                    <button
                      className="ui-button ui-button-small"
                      disabled={busyId !== null}
                      type="submit"
                    >
                      Save
                    </button>
                    <button
                      className="ui-button ui-button-small"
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
                ),
            },
            {
              key: "status",
              header: "Status",
              cell: (fragrance) => (
                <StatusBadge tone={fragrance.isActive ? "success" : "neutral"}>
                  {fragrance.isActive ? "Active" : "Inactive"}
                </StatusBadge>
              ),
            },
            { key: "products", header: "Products", align: "end", cell: (fragrance) => fragrance.productCount },
            {
              key: "actions",
              header: "Actions",
              hideHeader: true,
              cell: (fragrance) =>
                editingId !== fragrance.id && (
                  <div className="ui-row-actions">
                    <button
                      aria-label={`Edit ${fragrance.name}`}
                      className="ui-button ui-button-small"
                      onClick={() => startEdit(fragrance)}
                      type="button"
                    >
                      Edit
                    </button>
                    <button
                      aria-label={`${fragrance.isActive ? "Deactivate" : "Activate"} ${fragrance.name}`}
                      className="ui-button ui-button-small"
                      disabled={busyId !== null}
                      onClick={() =>
                        fragrance.isActive
                          ? setDeactivating(fragrance)
                          : void setStatus(fragrance, true)
                      }
                      type="button"
                    >
                      {fragrance.isActive ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                ),
            },
          ]}
          empty={
            <EmptyState title={fragrances.length ? "No matching fragrances" : "No fragrances yet"}>
              {fragrances.length
                ? "Try another search term or clear the status filter."
                : "Add the first fragrance above. No sample records are preloaded."}
            </EmptyState>
          }
          label="Fragrances"
          rowKey={(fragrance) => fragrance.id}
          rows={filteredFragrances}
        />
      </Card>

      <ConfirmModal
        cancelLabel="Keep active"
        confirmLabel="Deactivate"
        onCancel={() => setDeactivating(null)}
        onConfirm={() => {
          const fragrance = deactivating;
          setDeactivating(null);
          if (fragrance) void setStatus(fragrance, false);
        }}
        open={deactivating !== null}
        title={`Deactivate "${deactivating?.name ?? ""}"?`}
      >
        It will remain assigned to existing products.
      </ConfirmModal>
    </div>
  );
}
