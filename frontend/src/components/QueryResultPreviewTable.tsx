import { type ReactNode, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PlainCellValue } from "@/components/PlainCellValue";
import { getPlainValue } from "@/modules/sql-editor/components/ResultView/cell-value";
import { QueryResultTableGrid } from "@/modules/sql-editor/components/ResultView/QueryResultTableGrid";
import type {
  ResultTableColumn,
  ResultTableRow,
} from "@/modules/sql-editor/components/ResultView/types";
import type { QueryRow, RowValue } from "@/types/proto-es/v1/sql_service_pb";
import { extractSQLRowValuePlain } from "@/utils/v1/sql";

export const queryCellText = (
  value: RowValue | undefined,
  columnType?: string
) => {
  if (!value) return undefined;
  if (columnType) return getPlainValue(value, columnType, undefined);
  const plain = extractSQLRowValuePlain(value);
  if (plain === null || plain === undefined) return plain;
  return String(plain);
};

export function QueryResultPreviewTable({
  resultSet,
  className,
  renderHeader,
}: {
  renderHeader?: (column: ResultTableColumn, index: number) => ReactNode;
  resultSet: {
    columns: string[];
    columnTypes: string[];
    rows: QueryRow[];
    returnedRowCount: number;
  };
  className?: string;
}) {
  const { t } = useTranslation();
  const columns = useMemo<ResultTableColumn[]>(
    () =>
      resultSet.columns.map((name, index) => ({
        id: String(index),
        name,
        columnType: resultSet.columnTypes[index] ?? "",
      })),
    [resultSet.columns, resultSet.columnTypes]
  );
  const rows = useMemo<ResultTableRow[]>(
    () => resultSet.rows.map((item, key) => ({ key, item })),
    [resultSet.rows]
  );
  const getRowCellContent = useCallback(
    (columnIndex: number) => {
      for (let i = 0; i < Math.min(3, rows.length); i++) {
        const plain = queryCellText(
          rows[i]?.item.values[columnIndex],
          columns[columnIndex]?.columnType
        );
        if (plain) return plain;
      }
      return undefined;
    },
    [rows, columns]
  );

  return (
    <>
      <QueryResultTableGrid
        rows={rows}
        columns={columns}
        getRowCellContent={getRowCellContent}
        renderHeader={
          renderHeader ??
          ((column) => (
            <span className="min-w-0 truncate select-none" title={column.name}>
              {column.name}
            </span>
          ))
        }
        renderRowIndex={(rowIndex) => (
          <span className="textinfolabel pl-1 pr-1 truncate">
            {rowIndex + 1}
          </span>
        )}
        renderCell={(rowIndex, columnIndex) => {
          const value = rows[rowIndex]?.item.values[columnIndex];
          if (!value) return null;
          const displayValue = queryCellText(
            value,
            columns[columnIndex]?.columnType
          );
          return (
            <div className="relative flex h-full w-full items-center px-2 py-1 select-none">
              <div
                className="line-clamp-3 text-start font-mono whitespace-pre"
                title={displayValue ?? undefined}
              >
                <PlainCellValue value={displayValue} />
              </div>
            </div>
          );
        }}
        className={className}
      />
      {rows.length === 0 && resultSet.returnedRowCount === 0 && (
        <div className="px-2 py-3 text-center text-control-light">
          {t("common.no-data")}
        </div>
      )}
    </>
  );
}
