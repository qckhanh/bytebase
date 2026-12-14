import { create } from "@bufbuild/protobuf";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  RefreshCw,
  SquareTerminal,
} from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { router } from "@/app/router";
import { QueryResultPreviewTable } from "@/components/QueryResultPreviewTable";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  WorkspacePageLayout,
  WorkspacePageToolbar,
} from "@/components/WorkspacePageLayout";
import { PagedTableFooter, usePagedData } from "@/hooks/usePagedData";
import { useAppStore } from "@/stores/app";
import type {
  Database,
  TableMetadata,
} from "@/types/proto-es/v1/database_service_pb";
import {
  QueryRequestSchema,
  type QueryResult,
} from "@/types/proto-es/v1/sql_service_pb";
import { autoSQLEditorDatabaseRoute } from "@/utils/auto-route";
import { extractGrpcErrorMessage } from "@/utils/connect";
import {
  extractDatabaseResourceName,
  getDatabaseEngine,
} from "@/utils/v1/database";
import { TABLE_PREVIEW_LIMIT } from "@/utils/v1/sql";
import { TableQueryControls } from "./TableQueryControls";
import {
  buildTableQuery,
  explorerEngines,
  initialQuery,
  type TableQuery,
} from "./tableQuery";

export function TableExplorer({
  database,
  schema,
  table,
  preview,
  breadcrumb,
}: {
  database: Database;
  schema: string;
  table: TableMetadata;
  preview: string;
  breadcrumb: ReactNode;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(initialQuery);
  const [error, setError] = useState("");
  const [fields, setFields] =
    useState<Pick<QueryResult, "columnNames" | "columnTypeNames">>();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const engine = getDatabaseEngine(database);
  const interactive = explorerEngines.has(engine) && table.columns.length > 0;
  const noData = t("common.no-data");
  const fetchList = useCallback(
    async ({
      pageSize,
      pageToken,
    }: {
      pageSize: number;
      pageToken: string;
    }) => {
      controller.current?.abort();
      controller.current = new AbortController();
      const { signal } = controller.current;
      setError("");
      if (!pageToken) setFields(undefined);
      const offset = Number(pageToken);
      const limit = interactive ? pageSize + 1 : TABLE_PREVIEW_LIMIT;
      const statement = interactive
        ? buildTableQuery(engine, schema, table, query, limit, offset)
        : preview;
      try {
        const response = await useAppStore.getState().query(
          create(QueryRequestSchema, {
            name: database.name,
            schema,
            container: table.name,
            statement,
            limit,
          }),
          signal
        );
        signal.throwIfAborted();
        const result = response.results[0];
        if (response.error || result?.error || !result)
          throw new Error(response.error || result?.error || noData);
        setFields({
          columnNames: result.columnNames,
          columnTypeNames: result.columnTypeNames,
        });
        const rows = interactive ? result.rows.slice(0, pageSize) : result.rows;
        return {
          list: rows.map((row, i) => ({ name: String(offset + i), row })),
          nextPageToken:
            interactive && result.rows.length > pageSize
              ? String(offset + pageSize)
              : undefined,
        };
      } catch (err) {
        if (!signal.aborted) setError(extractGrpcErrorMessage(err));
        return { list: [], nextPageToken: pageToken };
      }
    },
    [database.name, schema, table, engine, interactive, preview, query, noData]
  );
  const page = usePagedData({ sessionKey: "bb.table-explorer", fetchList });
  const { instance } = extractDatabaseResourceName(database.name);
  const editor = router.resolve({
    ...autoSQLEditorDatabaseRoute(database),
    query: { parent: instance, schema, table: table.name, preview: "1" },
  });
  const statement = interactive
    ? buildTableQuery(
        engine,
        schema,
        table,
        query,
        Math.max(page.pageSize, page.dataList.length)
      )
    : preview;
  const sort = (column: string, multiple: boolean) => {
    const current = query.sorts.find((s) => s.column === column);
    const sorts: TableQuery["sorts"] = multiple ? [...query.sorts] : [];
    if (!current) sorts.push({ column, direction: "ASC" });
    else if (multiple) {
      const index = sorts.indexOf(current);
      if (current.direction === "ASC")
        sorts[index] = { column, direction: "DESC" };
      else sorts.splice(index, 1);
    } else if (current.direction === "ASC")
      sorts.push({ column, direction: "DESC" });
    setQuery({ ...query, sorts });
  };
  return (
    <WorkspacePageLayout className="h-full">
      <WorkspacePageToolbar className="flex-wrap gap-y-2">
        {breadcrumb}
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            appearance="secondary"
            aria-label={t("common.refresh")}
            title={t("common.refresh")}
            disabled={page.isLoading || page.isFetchingMore}
            onClick={page.refresh}
          >
            <RefreshCw />
          </Button>
          <Link
            to={editor.href}
            className={buttonVariants({ size: "sm" })}
            state={{
              tablePreview: {
                database: database.name,
                schema,
                table: table.name,
                statement,
              },
            }}
          >
            <SquareTerminal />
            {t("database.open-sql-editor")}
          </Link>
        </div>
      </WorkspacePageToolbar>
      {interactive ? (
        <TableQueryControls table={table} query={query} onChange={setQuery} />
      ) : (
        <Alert variant="info">{t("database-explorer.preview-only")}</Alert>
      )}
      {error && (
        <Alert variant="error" role="alert">
          {error}
        </Alert>
      )}
      {page.isLoading ? (
        <div role="status">{t("sql-editor.loading-data")}</div>
      ) : (
        fields && (
          <>
            <QueryResultPreviewTable
              resultSet={{
                columns: fields.columnNames,
                columnTypes: fields.columnTypeNames,
                rows: page.dataList.map((item) => item.row),
                returnedRowCount: page.dataList.length,
              }}
              renderHeader={
                interactive && (!query.summary || query.summary.groupBy)
                  ? ({ name }) => {
                      const index = query.sorts.findIndex(
                        (s) => s.column === name
                      );
                      const direction = query.sorts[index]?.direction;
                      const Icon =
                        direction === "ASC"
                          ? ArrowUp
                          : direction === "DESC"
                            ? ArrowDown
                            : ArrowUpDown;
                      return (
                        <Button
                          appearance={direction ? "ghost" : "secondary"}
                          size="xs"
                          className="min-w-0 px-0"
                          title={
                            name + " · " + t("database-explorer.sort-hint")
                          }
                          aria-label={[
                            t("issue.sort.sort"),
                            name,
                            direction &&
                              (direction === "ASC"
                                ? t("issue.sort.ascending")
                                : t("issue.sort.descending")),
                          ]
                            .filter(Boolean)
                            .join(" ")}
                          onClick={(event) => sort(name, event.shiftKey)}
                        >
                          <span className="truncate">{name}</span>
                          <Icon />
                          {index >= 0 && query.sorts.length > 1 && index + 1}
                        </Button>
                      );
                    }
                  : undefined
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-control-light">
                {t("common.rows.n-rows", { n: page.dataList.length })}
              </span>
              {interactive && (
                <PagedTableFooter {...page} onLoadMore={page.loadMore} />
              )}
            </div>
          </>
        )
      )}
    </WorkspacePageLayout>
  );
}
