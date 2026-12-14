import { create } from "@bufbuild/protobuf";
import { ChevronRight, DatabaseIcon, Table2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { databaseServiceClientConnect } from "@/api";
import { useCurrentRoute, WORKSPACE_ROUTE_BROWSE } from "@/app/router";
import { EngineIcon } from "@/components/EngineIcon";
import { RouterLink } from "@/components/RouterLink";
import { SQLEditorButton } from "@/components/SQLEditorButton";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { QuickLinkLink } from "@/components/ui/quick-link";
import { SearchInput } from "@/components/ui/search-input";
import {
  WorkspacePageLayout,
  WorkspacePageToolbar,
} from "@/components/WorkspacePageLayout";
import { PagedTableFooter, usePagedData } from "@/hooks/usePagedData";
import { useAppStore } from "@/stores/app";
import { buildDatabaseFilter } from "@/stores/app/utils";
import {
  type Database,
  type DatabaseMetadata,
  SearchDatabasesRequestSchema,
} from "@/types/proto-es/v1/database_service_pb";

import { extractGrpcErrorMessage } from "@/utils/connect";
import {
  extractDatabaseResourceName,
  getDatabaseEngine,
} from "@/utils/v1/database";
import { getTablePreviewStatement } from "@/utils/v1/sql";

import { TableExplorer } from "./TableExplorer";

const grid =
  "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";
const card =
  "min-w-0 justify-start gap-3 hover:border-accent [&>span:last-child]:min-w-0";
const browse = (query?: Record<string, string>) => ({
  name: WORKSPACE_ROUTE_BROWSE,
  query,
});

export function DatabaseBrowserPage() {
  const { query } = useCurrentRoute();
  const database = typeof query.database === "string" ? query.database : "";
  const schema = typeof query.schema === "string" ? query.schema : "";
  const table = typeof query.table === "string" ? query.table : "";
  return database ? (
    <DatabaseContents
      key={JSON.stringify([database, schema, table])}
      name={database}
      schema={schema}
      table={table}
    />
  ) : (
    <DatabaseCards />
  );
}

function ListStatus({
  error,
  retry,
  search,
  clear,
  empty,
}: {
  error?: string;
  retry: () => void;
  search?: string;
  clear?: () => void;
  empty?: string;
}) {
  const { t } = useTranslation();
  return (
    <Alert variant={error ? "error" : "info"} role={error ? "alert" : "status"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="break-words">
          {error || (search ? t("common.search-no-result") : empty)}
        </span>
        {(error || search) && (
          <Button
            size="sm"
            appearance="secondary"
            onClick={error ? retry : clear}
          >
            {error ? t("common.refresh") : t("common.clear-filters")}
          </Button>
        )}
      </div>
    </Alert>
  );
}

function DatabaseCards() {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  return (
    <WorkspacePageLayout>
      <WorkspacePageToolbar className="flex-wrap gap-y-2">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <DatabaseIcon className="size-6 text-accent" />
          {t("common.databases")}
        </h1>
        <SearchInput
          wrapperClassName="min-w-48 max-w-sm"
          value={search}
          aria-label={t("database.filter-database")}
          placeholder={t("database.filter-database")}
          onChange={(event) => setSearch(event.target.value)}
        />
      </WorkspacePageToolbar>
      <DatabaseGrid key={search} search={search} clear={() => setSearch("")} />
    </WorkspacePageLayout>
  );
}

function DatabaseGrid({
  search,
  clear,
}: {
  search: string;
  clear: () => void;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState("");
  const fetchList = useCallback(
    async (page: { pageSize: number; pageToken: string }) => {
      setError("");
      try {
        const { databases, nextPageToken } =
          await databaseServiceClientConnect.searchDatabases(
            create(SearchDatabasesRequestSchema, {
              ...page,
              filter: buildDatabaseFilter({ query: search }),
            })
          );
        return { list: databases, nextPageToken };
      } catch (err) {
        setError(extractGrpcErrorMessage(err));
        throw err;
      }
    },
    [search]
  );
  const page = usePagedData({
    sessionKey: "bb.database-browser",
    cacheKey: JSON.stringify(["browse", search]),
    fetchList,
  });
  if (page.isLoading)
    return <div role="status">{t("sql-editor.loading-databases")}</div>;
  return (
    <>
      {(error || !page.dataList.length) && (
        <ListStatus
          error={error}
          retry={page.hasMore ? page.loadMore : page.refresh}
          search={search}
          clear={clear}
          empty={t("agent.resource-picker.no-databases")}
        />
      )}
      <div className={grid}>
        {page.dataList.map((db) => {
          const { databaseName, instanceName } = extractDatabaseResourceName(
            db.name
          );
          const instance = db.instanceResource?.title || instanceName;
          return (
            <QuickLinkLink
              key={db.name}
              to={browse({ database: db.name })}
              className={card}
              icon={
                <EngineIcon engine={getDatabaseEngine(db)} className="size-8" />
              }
            >
              <span
                className="block truncate text-base font-semibold"
                title={databaseName}
              >
                {databaseName}
              </span>
              <span
                className="block truncate text-xs text-control-light"
                title={instance}
              >
                {instance}
              </span>
            </QuickLinkLink>
          );
        })}
      </div>
      {page.dataList.length > 0 && (
        <PagedTableFooter {...page} onLoadMore={page.loadMore} />
      )}
    </>
  );
}

function DatabaseContents({
  name,
  schema,
  table,
}: {
  name: string;
  schema: string;
  table: string;
}) {
  const { t } = useTranslation();
  const [database, setDatabase] = useState<Database>();
  const [metadata, setMetadata] = useState<DatabaseMetadata>();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { databaseName, instance } = extractDatabaseResourceName(name);
  const notFound = t("common.resource-not-found");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const load = async () => {
      const store = useAppStore.getState();
      const db = await store.getOrFetchDatabaseByName(name);
      if (signal.aborted) return;
      if (db.name !== name) throw new Error(notFound);
      setDatabase(db);
      const data = await store.getOrFetchDatabaseMetadata({
        database: name,
        silent: true,
        skipCache: attempt > 0,
      });
      if (signal.aborted) return;
      setMetadata(data);
    };
    void load().catch((err) => {
      if (!signal.aborted) setError(extractGrpcErrorMessage(err));
    });
    return () => controller.abort();
  }, [name, attempt, notFound]);

  const retry = () => {
    setError("");
    setAttempt((n) => n + 1);
  };
  const keyword = search.trim().toLowerCase();
  const selected = metadata?.schemas
    .find((s) => s.name === schema)
    ?.tables.find((item) => item.name === table);
  const preview =
    database &&
    table &&
    getTablePreviewStatement(
      metadata,
      getDatabaseEngine(database),
      schema,
      table
    );
  const tables = table
    ? undefined
    : metadata?.schemas.flatMap((s) =>
        s.tables
          .filter((item) =>
            [s.name, item.name].join(".").toLowerCase().includes(keyword)
          )
          .map((item) => ({ schema: s.name, name: item.name }))
      );
  const breadcrumb = (
    <h1 className="flex min-w-0 flex-wrap items-center gap-1.5 text-base font-semibold">
      <RouterLink
        to={browse()}
        className="text-control-light hover:text-accent"
      >
        {t("common.databases")}
      </RouterLink>
      <ChevronRight className="size-4 shrink-0 text-control-light" />
      {table ? (
        <>
          <RouterLink
            to={browse({ database: name })}
            className="truncate text-control-light hover:text-accent"
            title={databaseName}
          >
            {databaseName}
          </RouterLink>
          <ChevronRight className="size-4 shrink-0 text-control-light" />
          <span className="break-all">
            {schema && `${schema}.`}
            {table}
          </span>
        </>
      ) : (
        <span className="break-all">{databaseName}</span>
      )}
    </h1>
  );
  if (database && selected && preview && !error) {
    return (
      <TableExplorer
        database={database}
        schema={schema}
        table={selected}
        preview={preview}
        breadcrumb={breadcrumb}
      />
    );
  }
  return (
    <WorkspacePageLayout>
      <WorkspacePageToolbar className="flex-wrap gap-y-2">
        {breadcrumb}
        {database && (
          <SQLEditorButton
            database={database}
            label={t("database.open-sql-editor")}
            query={{ parent: instance }}
          />
        )}
      </WorkspacePageToolbar>
      {!table && (
        <SearchInput
          wrapperClassName="max-w-sm"
          value={search}
          aria-label={t("common.search")}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {error ? (
        <ListStatus error={error} retry={retry} />
      ) : table && metadata ? (
        <ListStatus error={notFound} retry={retry} />
      ) : !tables ? (
        <div role="status">{t("sql-editor.loading-data")}</div>
      ) : !tables.length ? (
        <ListStatus
          retry={retry}
          search={search}
          clear={() => setSearch("")}
          empty={t("schema-editor.table.no-tables")}
        />
      ) : (
        <div className={grid}>
          {tables.map((item) => (
            <QuickLinkLink
              key={JSON.stringify([item.schema, item.name])}
              to={browse({
                database: name,
                schema: item.schema,
                table: item.name,
              })}
              className={card}
              icon={<Table2 className="size-5 text-accent" />}
            >
              <span className="block truncate font-medium" title={item.name}>
                {item.name}
              </span>
              {item.schema && (
                <span
                  className="block truncate text-xs text-control-light"
                  title={item.schema}
                >
                  {item.schema}
                </span>
              )}
            </QuickLinkLink>
          ))}
        </div>
      )}
    </WorkspacePageLayout>
  );
}
