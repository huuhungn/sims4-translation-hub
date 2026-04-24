import type { ReactNode } from 'react';
import { AdminEmptyState } from './AdminEmptyState';

export type AdminDataTableColumn<T> = {
  key: string;
  header: ReactNode;
  className?: string;
  render: (row: T) => ReactNode;
};

export function AdminDataTable<T>(props: {
  rows: T[];
  columns: AdminDataTableColumn<T>[];
  getRowKey: (row: T) => string | number;
  emptyTitle?: string;
  emptyDescription?: string;
}) {
  if (props.rows.length === 0) {
    return (
      <div className="p-5">
        <AdminEmptyState
          title={props.emptyTitle ?? 'No results'}
          description={props.emptyDescription ?? 'No records match the current filters.'}
        />
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-zinc-800 text-sm">
        <thead className="bg-zinc-950/80 text-left text-xs uppercase tracking-[0.18em] text-zinc-500">
          <tr>
            {props.columns.map((column) => (
              <th key={column.key} className={column.className ?? 'px-5 py-4'}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {props.rows.map((row) => (
            <tr key={props.getRowKey(row)} className="bg-zinc-900/40 align-top">
              {props.columns.map((column) => (
                <td key={column.key} className={column.className ?? 'px-5 py-4'}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
