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
          title={props.emptyTitle ?? 'Không có kết quả'}
          description={props.emptyDescription ?? 'Không có mục nào khớp bộ lọc hiện tại.'}
        />
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="min-w-[760px] w-full divide-y divide-border text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase tracking-[0.18em] text-muted-foreground">
          <tr>
            {props.columns.map((column) => (
              <th key={column.key} className={column.className ?? 'px-5 py-4'}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {props.rows.map((row) => (
            <tr key={props.getRowKey(row)} className="bg-card/40 align-top transition-colors hover:bg-accent/50">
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
