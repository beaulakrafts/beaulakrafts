import type { ReactNode } from "react";

export type DataTableColumn<Row> = {
  key: string;
  header: string;
  // Shown in the heading in place of the plain name, such as a sort link.
  headerContent?: ReactNode;
  cell: (row: Row) => ReactNode;
  // Numbers and money line up on the right.
  align?: "start" | "end";
  // Keeps short values such as dates on one line.
  nowrap?: boolean;
  // For columns such as tick boxes or photos: the name is read out but not shown.
  hideHeader?: boolean;
};

function cellClass(column: { align?: "start" | "end"; nowrap?: boolean; hideHeader?: boolean }) {
  const names = [
    column.align === "end" && "ui-align-end",
    column.nowrap && "ui-nowrap",
    column.hideHeader && "ui-no-label",
  ].filter(Boolean);
  return names.length ? names.join(" ") : undefined;
}

// A table on wide screens; on phones each row becomes a small stacked card,
// with the column name shown beside each value.
export function DataTable<Row>({
  label,
  columns,
  rows,
  rowKey,
  empty,
}: {
  label: string;
  columns: DataTableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  empty?: ReactNode;
}) {
  if (rows.length === 0 && empty) return <>{empty}</>;
  return (
    <div className="ui-table-wrap">
      <table className="ui-table">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th className={cellClass(column)} key={column.key} scope="col">
                {column.hideHeader ? <span className="sr-only">{column.header}</span> : column.headerContent ?? column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) => (
                <td
                  className={cellClass(column)}
                  data-label={column.hideHeader ? undefined : column.header}
                  key={column.key}
                >
                  <span className="ui-cell">{column.cell(row)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
