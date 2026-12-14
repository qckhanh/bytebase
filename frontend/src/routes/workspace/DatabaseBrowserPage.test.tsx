import { create } from "@bufbuild/protobuf";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { databaseServiceClientConnect } from "@/api";
import { setAppRouter, setRouteNameIndex } from "@/app/router/navigation";
import { buildRouteNameIndex } from "@/app/router/routes";
import { useAppStore } from "@/stores/app";
import { Engine } from "@/types/proto-es/v1/common_pb";
import {
  DatabaseMetadataSchema,
  DatabaseSchema$,
  SearchDatabasesResponseSchema,
} from "@/types/proto-es/v1/database_service_pb";
import { QueryResultSchema } from "@/types/proto-es/v1/sql_service_pb";
import { DatabaseBrowserPage } from "./DatabaseBrowserPage";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return {
    initReactI18next: { type: "3rdParty", init: vi.fn() },
    useTranslation: () => ({ t }),
  };
});

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: 0,
      })),
    getTotalSize: () => count * 35,
  }),
}));

const parent = "projects/demo/instances/main";
const database = create(DatabaseSchema$, {
  name: `${parent}/databases/shop`,
  project: "projects/demo",
  instanceResource: { name: parent, engine: Engine.POSTGRES, title: "Main" },
});
const metadata = create(DatabaseMetadataSchema, {
  schemas: ["public", "archive"].map((name) => ({
    name,
    tables: [
      {
        name: "orders",
        columns: [
          { name: "status", type: "text" },
          { name: "id", type: "bigint" },
        ],
        indexes: [{ primary: true, expressions: ["id"] }],
      },
    ],
  })),
});

function openBrowser(table?: string) {
  const search = table
    ? new URLSearchParams({
        database: database.name,
        schema: "archive",
        table,
      }).toString()
    : "";
  const router = createMemoryRouter(
    [
      { path: "/browse/databases", Component: DatabaseBrowserPage },
      { path: "/sql-editor/*", element: null },
    ],
    { initialEntries: [`/browse/databases?${search}`] }
  );
  setAppRouter(router);
  return { ...render(<RouterProvider router={router} />), router };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  setRouteNameIndex(buildRouteNameIndex());
  vi.spyOn(databaseServiceClientConnect, "searchDatabases").mockResolvedValue(
    create(SearchDatabasesResponseSchema, { databases: [database] })
  );
  const store = useAppStore.getState();
  vi.spyOn(store, "getOrFetchDatabaseByName").mockResolvedValue(database);
  vi.spyOn(store, "getOrFetchDatabaseMetadata").mockResolvedValue(metadata);
});

afterEach(() => vi.restoreAllMocks());

test("browses a project database, previews only the selected schema and links to the same SQL Editor target", async () => {
  const query = vi.spyOn(useAppStore.getState(), "query").mockResolvedValue({
    error: "",
    results: [
      create(QueryResultSchema, {
        columnNames: ["status"],
        columnTypeNames: ["text"],
        rows: [
          { values: [{ kind: { case: "stringValue", value: "received" } }] },
        ],
      }),
    ],
  });
  openBrowser();
  fireEvent.click(await screen.findByText("shop"));
  expect(await screen.findAllByText("orders")).toHaveLength(2);
  expect(query).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("archive"));
  expect(await screen.findByRole("table")).toHaveTextContent("received");
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({
      name: database.name,
      schema: "archive",
      container: "orders",
      limit: 51,
      statement: 'SELECT * FROM "archive"."orders" ORDER BY "id" LIMIT 51;',
    }),
    expect.any(AbortSignal)
  );
  const editor = screen.getByRole<HTMLAnchorElement>("link", {
    name: "database.open-sql-editor",
  });
  expect(editor.pathname).toBe(
    "/sql-editor/projects/demo/instances/main/databases/shop"
  );
  expect(Object.fromEntries(new URLSearchParams(editor.search))).toEqual({
    parent,
    schema: "archive",
    table: "orders",
    preview: "1",
  });
  fireEvent.click(screen.getByText("shop"));
  expect(await screen.findAllByText("orders")).toHaveLength(2);
  expect(screen.queryByRole("table")).toBeNull();
});

test("does not query an unknown table from a link", async () => {
  const query = vi.spyOn(useAppStore.getState(), "query");
  openBrowser("missing");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "common.resource-not-found"
  );
  expect(query).not.toHaveBeenCalled();
});

test("keeps query errors inline and cancels an in-flight retry when leaving", async () => {
  const query = vi
    .spyOn(useAppStore.getState(), "query")
    .mockResolvedValueOnce({ error: "Permission denied", results: [] })
    .mockImplementationOnce(() => new Promise(() => {}));
  const { unmount } = openBrowser("orders");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Permission denied"
  );
  fireEvent.click(screen.getByRole("button", { name: "common.refresh" }));
  await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  const signal = query.mock.calls[1][1];
  expect(signal.aborted).toBe(false);
  unmount();
  expect(signal.aborted).toBe(true);
});

function mockRows(count: number) {
  return vi.spyOn(useAppStore.getState(), "query").mockResolvedValue({
    error: "",
    results: [
      create(QueryResultSchema, {
        columnNames: ["status", "id"],
        columnTypeNames: ["text", "bigint"],
        rows: Array.from({ length: count }, (_, i) => ({
          values: [
            { kind: { case: "stringValue" as const, value: "value-" + i } },
          ],
        })),
      }),
    ],
  });
}

test("applies filters to the whole table after loading more and sends the sorted draft without exposing values in the URL", async () => {
  const query = mockRows(51);
  const { router } = openBrowser("orders");
  fireEvent.click(await screen.findByText("common.load-more"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      "LIMIT 51 OFFSET 50;"
    )
  );
  fireEvent.click(screen.getByText("common.filter"));
  fireEvent.change(screen.getByLabelText("common.value"), {
    target: { value: "paid" },
  });
  fireEvent.click(screen.getByText("database-explorer.apply"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      `WHERE "status" = 'paid' ORDER BY "id" LIMIT 51;`
    )
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "issue.sort.sort status" })
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "issue.sort.sort id" }),
    { shiftKey: true }
  );
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      'ORDER BY "status" ASC, "id" ASC LIMIT 51;'
    )
  );
  const editor = screen.getByRole("link", { name: "database.open-sql-editor" });
  fireEvent.click(editor);
  await waitFor(() =>
    expect(router.state.location.state?.tablePreview.statement).toBe(
      `SELECT * FROM "archive"."orders" WHERE "status" = 'paid' ORDER BY "status" ASC, "id" ASC LIMIT 50;`
    )
  );
  expect(router.state.location.search).not.toContain("paid");
});

test("projects selected columns, summarizes by group, and resets to raw rows", async () => {
  const query = mockRows(1);
  openBrowser("orders");
  fireEvent.click(await screen.findByText("database.columns"));
  fireEvent.click(screen.getByRole("checkbox", { name: "id" }));
  fireEvent.click(screen.getByText("database-explorer.apply"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      'SELECT "status" FROM'
    )
  );
  fireEvent.click(screen.getByText("database-explorer.summarize"));
  fireEvent.click(screen.getByText("common.all"));
  fireEvent.click(await screen.findByRole("option", { name: /status/ }));
  fireEvent.click(screen.getByText("database-explorer.apply"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      'SELECT "status", COUNT(*) AS "row_count" FROM "archive"."orders" GROUP BY "status"'
    )
  );
  fireEvent.click(screen.getByText("common.reset"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toBe(
      'SELECT * FROM "archive"."orders" ORDER BY "id" LIMIT 51;'
    )
  );
});

test("edits or removes filters and combines conditions before reloading", async () => {
  const query = mockRows(2);
  openBrowser("orders");
  const addFilter = async (value: string) => {
    fireEvent.click(await screen.findByText("common.filter"));
    fireEvent.change(screen.getByLabelText("common.value"), {
      target: { value },
    });
    fireEvent.click(screen.getByText("database-explorer.apply"));
  };
  await addFilter("pending");
  await addFilter("paid");
  fireEvent.click(screen.getByText("common.or"));
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      `WHERE "status" = 'pending' OR "status" = 'paid'`
    )
  );
  fireEvent.click(screen.getByRole("button", { name: "status = pending" }));
  fireEvent.change(screen.getByLabelText("common.value"), {
    target: { value: "processing" },
  });
  fireEvent.click(screen.getByText("database-explorer.apply"));
  fireEvent.click(
    screen.getByRole("button", { name: "common.remove status = paid" })
  );
  await waitFor(() =>
    expect(query.mock.calls.at(-1)?.[0].statement).toContain(
      `WHERE "status" = 'processing' ORDER BY`
    )
  );
});
