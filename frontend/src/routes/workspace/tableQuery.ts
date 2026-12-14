import { Engine } from "@/types/proto-es/v1/common_pb";
import type { TableMetadata } from "@/types/proto-es/v1/database_service_pb";
import {
  escapeSQLStringLiteral,
  generateSchemaAndTableNameInSQL,
  wrapSQLIdentifier,
} from "@/utils/v1/sql";

export const explorerEngines = new Set([
  Engine.POSTGRES,
  Engine.COCKROACHDB,
  Engine.REDSHIFT,
  Engine.SNOWFLAKE,
  Engine.MYSQL,
  Engine.MARIADB,
  Engine.TIDB,
  Engine.OCEANBASE,
  Engine.MSSQL,
  Engine.ORACLE,
]);

const comparisons = {
  eq: "=",
  ne: "<>",
  gt: ">",
  gte: ">=",
  lt: "<",
  lte: "<=",
};
export type Filter = {
  column: string;
  operator:
    | keyof typeof comparisons
    | "contains"
    | "starts"
    | "ends"
    | "null"
    | "not-null";
  value: string;
};
export type Summary = {
  metric: "count" | "sum" | "avg" | "min" | "max";
  column: string;
  groupBy: string;
};
export type TableQuery = {
  filters: Filter[];
  match: "AND" | "OR";
  sorts: { column: string; direction: "ASC" | "DESC" }[];
  columns: string[];
  summary?: Summary;
};
export const initialQuery: TableQuery = {
  filters: [],
  match: "AND",
  sorts: [],
  columns: [],
};

export function columnKind(type: string) {
  if (
    /^(tinyint|smallint|mediumint|int[248]?|integer|bigint|number|numeric|decimal|real|float[48]?|double|money|serial|bigserial)\b/i.test(
      type
    )
  )
    return "number";
  if (/^(bool|boolean)\b/i.test(type)) return "boolean";
  if (
    /^(n?var)?(char|character)|^(n?text|string|tinytext|mediumtext|longtext)\b/i.test(
      type
    )
  )
    return "text";
  return "other";
}

export const isNullCheck = (op: Filter["operator"]) =>
  op === "null" || op === "not-null";
export const isNumericValue = (value: string) =>
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value);

function literal(value: string, engine: Engine) {
  if (engine === Engine.POSTGRES || engine === Engine.COCKROACHDB) {
    if (value.includes("\\"))
      return (
        "E" + escapeSQLStringLiteral(value.replaceAll("\\", "\\\\"), engine)
      );
  }
  if (engine === Engine.REDSHIFT || engine === Engine.SNOWFLAKE) {
    value = value.replaceAll("\\", "\\\\");
  }
  return (
    (engine === Engine.MSSQL ? "N" : "") + escapeSQLStringLiteral(value, engine)
  );
}

export function buildTableQuery(
  engine: Engine,
  schema: string,
  table: TableMetadata,
  query: TableQuery,
  limit: number,
  offset = 0
) {
  const quote = (name: string) => wrapSQLIdentifier(name, engine);
  const { filters, summary, columns, sorts } = query;
  const group = summary?.groupBy;
  let projection = columns.length ? columns.map(quote).join(", ") : "*";
  if (summary) {
    const aggregate =
      summary.metric === "count"
        ? "COUNT(*)"
        : `${summary.metric.toUpperCase()}(${quote(summary.column)})`;
    const alias =
      summary.metric === "count" ? "row_count" : summary.metric + "_value";
    projection =
      (group ? quote(group) + ", " : "") +
      aggregate +
      " AS " +
      quote(alias === group ? "_" + alias : alias);
  }
  const parts = [
    `SELECT ${projection} FROM ${generateSchemaAndTableNameInSQL(engine, schema, table.name)}`,
  ];
  if (filters.length) {
    const conditions = filters.map(({ column, operator, value }) => {
      const field = quote(column);
      if (operator === "null") return field + " IS NULL";
      if (operator === "not-null") return field + " IS NOT NULL";
      if (
        operator === "contains" ||
        operator === "starts" ||
        operator === "ends"
      ) {
        let pattern = value.replace(/[!%_]/g, "!$&");
        if (engine === Engine.MSSQL) pattern = pattern.replaceAll("[", "![");
        if (operator !== "starts") pattern = "%" + pattern;
        if (operator !== "ends") pattern += "%";
        return `${field} LIKE ${literal(pattern, engine)} ESCAPE '!'`;
      }
      const kind = columnKind(
        table.columns.find((c) => c.name === column)?.type ?? ""
      );
      let operand = literal(value, engine);
      if (kind === "number" && isNumericValue(value)) operand = value;
      if (kind === "boolean" && (value === "true" || value === "false"))
        operand = value.toUpperCase();
      return `${field} ${comparisons[operator]} ${operand}`;
    });
    parts.push("WHERE " + conditions.join(` ${query.match} `));
  }
  if (group) parts.push("GROUP BY " + quote(group));
  if (!summary || group) {
    const order = sorts.map(
      ({ column, direction }) => quote(column) + " " + direction
    );
    // Keep tied rows in the same order when fetching successive pages.
    const primary =
      table.indexes.find((index) => index.primary) ??
      table.indexes.find(
        (index) =>
          index.unique &&
          index.expressions.every((name) =>
            table.columns.some((c) => c.name === name && !c.nullable)
          )
      );
    const keys = group
      ? [group]
      : (primary?.expressions ?? []).filter((key) =>
          table.columns.some((c) => c.name === key)
        );
    if (!keys.length && !order.length) {
      const first = table.columns.find(
        (c) =>
          columnKind(c.type) !== "other" &&
          !(engine === Engine.MSSQL && /^n?text$/i.test(c.type))
      );
      if (first) keys.push(first.name);
    }
    for (const key of keys) {
      if (!sorts.some((s) => s.column === key)) order.push(quote(key));
    }
    if (order.length) parts.push("ORDER BY " + order.join(", "));
    else if (engine === Engine.MSSQL) parts.push("ORDER BY (SELECT NULL)");
    if (engine === Engine.MSSQL || engine === Engine.ORACLE) {
      parts.push(`OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`);
    } else {
      parts.push(`LIMIT ${limit}` + (offset ? ` OFFSET ${offset}` : ""));
    }
  }
  return parts.join(" ") + ";";
}
