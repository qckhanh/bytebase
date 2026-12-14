import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { Engine } from "@/types/proto-es/v1/common_pb";
import { TableMetadataSchema } from "@/types/proto-es/v1/database_service_pb";
import { buildTableQuery, initialQuery, type TableQuery } from "./tableQuery";

const table = create(TableMetadataSchema, {
  name: "orders",
  columns: [
    { name: "id", type: "bigint" },
    { name: "status", type: "text" },
    { name: "cost", type: "decimal(20,2)" },
  ],
  indexes: [{ primary: true, expressions: ["id"] }],
});

test("filters and sorts before paging, escaping LIKE metacharacters and breaking ties by key", () => {
  const sql = buildTableQuery(
    Engine.POSTGRES,
    'a"b',
    table,
    {
      ...initialQuery,
      columns: ["status", "cost"],
      filters: [
        { column: "status", operator: "contains", value: "O'Brien!%_" },
        { column: "cost", operator: "gte", value: "12.34" },
      ],
      sorts: [
        { column: "cost", direction: "DESC" },
        { column: "status", direction: "ASC" },
      ],
    },
    51,
    50
  );
  expect(sql).toBe(
    `SELECT "status", "cost" FROM "a""b"."orders" WHERE "status" LIKE '%O''Brien!!!%!_%' ESCAPE '!' AND "cost" >= 12.34 ORDER BY "cost" DESC, "status" ASC, "id" LIMIT 51 OFFSET 50;`
  );
});

test("aggregates all matching rows before ordering and paging groups", () => {
  const query: TableQuery = {
    ...initialQuery,
    match: "OR",
    filters: [
      { column: "status", operator: "null", value: "" },
      { column: "status", operator: "eq", value: "paid" },
    ],
    summary: { metric: "sum", column: "cost", groupBy: "status" },
    sorts: [{ column: "sum_value", direction: "DESC" }],
  };
  expect(buildTableQuery(Engine.MSSQL, "dbo", table, query, 51)).toBe(
    "SELECT [status], SUM([cost]) AS [sum_value] FROM [dbo].[orders] WHERE [status] IS NULL OR [status] = N'paid' GROUP BY [status] ORDER BY [sum_value] DESC, [status] OFFSET 0 ROWS FETCH NEXT 51 ROWS ONLY;"
  );
  expect(
    buildTableQuery(
      Engine.POSTGRES,
      "",
      table,
      {
        ...initialQuery,
        summary: { metric: "count", column: "", groupBy: "" },
      },
      51
    )
  ).toBe('SELECT COUNT(*) AS "row_count" FROM "orders";');
});

test("keeps text literals quoted and escapes backslashes on MySQL", () => {
  const sql = buildTableQuery(
    Engine.MYSQL,
    "",
    table,
    {
      ...initialQuery,
      filters: [
        { column: "status", operator: "eq", value: "a\\'b" },
        { column: "cost", operator: "gt", value: "1 + 2" },
      ],
    },
    11
  );
  expect(sql).toContain("WHERE `status` = 'a\\\\''b' AND `cost` > '1 + 2'");
});
