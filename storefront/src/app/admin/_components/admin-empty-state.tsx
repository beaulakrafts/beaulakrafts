export function AdminEmptyState({ message }: { message: string }) {
  return (
    <div className="admin-empty-state">
      <span aria-hidden="true" className="admin-empty-mark">
        —
      </span>
      <div>
        <h3>No connected data</h3>
        <p>{message}</p>
      </div>
    </div>
  );
}
