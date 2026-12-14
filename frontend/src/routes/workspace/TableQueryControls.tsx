import { Columns3, FilterIcon, RotateCcw, Sigma, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import type { TableMetadata } from "@/types/proto-es/v1/database_service_pb";
import {
  columnKind,
  type Filter,
  initialQuery,
  isNullCheck,
  isNumericValue,
  type Summary,
  type TableQuery,
} from "./tableQuery";

type Panel = "filter" | "summary" | "columns";

export function TableQueryControls({
  table,
  query,
  onChange,
}: {
  table: TableMetadata;
  query: TableQuery;
  onChange: (query: TableQuery) => void;
}) {
  const { t } = useTranslation();
  const [panel, setPanel] = useState<Panel>();
  const [editing, setEditing] = useState<number>();
  const [filter, setFilter] = useState<Filter>({
    column: table.columns[0].name,
    operator: "eq",
    value: "",
  });
  const [summary, setSummary] = useState<Summary>({
    metric: "count",
    column: "",
    groupBy: "",
  });
  const [columns, setColumns] = useState<string[]>([]);
  const options = table.columns.map(({ name, type }) => ({
    value: name,
    label: name,
    description: type,
  }));
  const numeric = options.filter((c) => columnKind(c.description) === "number");
  const type =
    options.find((c) => c.value === filter.column)?.description ?? "";
  const kind = columnKind(type);
  const labels = {
    eq: "=",
    ne: "≠",
    gt: ">",
    gte: "≥",
    lt: "<",
    lte: "≤",
    contains: t("database-explorer.contains"),
    starts: t("database-explorer.starts"),
    ends: t("database-explorer.ends"),
    null: t("database-explorer.null"),
    "not-null": t("database-explorer.not-null"),
  };
  const metrics = {
    count: t("database-explorer.count"),
    sum: t("database-explorer.sum"),
    avg: t("database-explorer.avg"),
    min: t("database-explorer.min"),
    max: t("database-explorer.max"),
  };
  const operators: Filter["operator"][] = ["eq", "ne"];
  if (kind !== "boolean") operators.push("gt", "gte", "lt", "lte");
  if (kind === "text") operators.push("contains", "starts", "ends");
  operators.push("null", "not-null");
  const needsValue = !isNullCheck(filter.operator);
  const invalidNumber =
    kind === "number" && needsValue && !isNumericValue(filter.value);
  const openFilter = (index?: number) => {
    setEditing(index);
    setFilter(
      index === undefined
        ? { column: options[0].value, operator: "eq", value: "" }
        : query.filters[index]
    );
    setPanel("filter");
  };
  const update = (changes: Partial<TableQuery>) => {
    onChange({ ...query, ...changes });
    setPanel(undefined);
  };
  const apply = () => {
    if (panel === "filter") {
      if (invalidNumber) return;
      const filters = [...query.filters];
      filters[editing ?? filters.length] = {
        ...filter,
        value: needsValue
          ? kind === "boolean"
            ? filter.value || "true"
            : filter.value
          : "",
      };
      update({ filters });
    } else if (panel === "summary") {
      update({ summary, sorts: [] });
    } else if (panel === "columns" && columns.length) {
      update({
        columns:
          columns.length === options.length
            ? []
            : options
                .filter((c) => columns.includes(c.value))
                .map((c) => c.value),
        sorts: query.sorts.filter((s) => columns.includes(s.column)),
      });
    }
  };
  const chip = (
    label: string,
    edit: () => void,
    remove: () => void,
    key: string | number
  ) => (
    <div
      key={key}
      className="inline-flex max-w-full items-center rounded-xs bg-control-bg"
    >
      <Button
        size="sm"
        appearance="ghost"
        className="min-w-0"
        title={label}
        onClick={edit}
      >
        <span className="truncate">{label}</span>
      </Button>
      <Button
        size="xs"
        appearance="secondary"
        aria-label={t("common.remove") + " " + label}
        onClick={remove}
      >
        <X />
      </Button>
    </div>
  );
  const openSummary = () => {
    setSummary(query.summary ?? { metric: "count", column: "", groupBy: "" });
    setPanel("summary");
  };
  const openColumns = () => {
    setColumns(
      query.columns.length ? query.columns : options.map((c) => c.value)
    );
    setPanel("columns");
  };
  const actions: [Panel, ReactNode, string, () => void][] = [
    [
      "filter",
      <FilterIcon key="filter" />,
      t("common.filter"),
      () => openFilter(),
    ],
    [
      "summary",
      <Sigma key="summary" />,
      t("database-explorer.summarize"),
      openSummary,
    ],
    ["columns", <Columns3 key="columns" />, t("database.columns"), openColumns],
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(([id, icon, label, open]) => (
          <Button
            key={id}
            size="sm"
            appearance={panel === id ? "soft" : "outline"}
            aria-expanded={panel === id}
            disabled={id === "columns" && !!query.summary}
            onClick={() => (panel === id ? setPanel(undefined) : open())}
          >
            {icon}
            {label}
          </Button>
        ))}
        {query.filters.length > 1 && (
          <SegmentedControl<"AND" | "OR">
            size="sm"
            ariaLabel={t("database-explorer.match")}
            value={query.match}
            options={[
              { value: "AND", label: t("common.and") },
              { value: "OR", label: t("common.or") },
            ]}
            onValueChange={(match) => onChange({ ...query, match })}
          />
        )}
        {query.filters.map((f, i) =>
          chip(
            [f.column, labels[f.operator], f.value].join(" ").trim(),
            () => openFilter(i),
            () => update({ filters: query.filters.filter((_, n) => n !== i) }),
            i
          )
        )}
        {query.summary &&
          chip(
            [
              metrics[query.summary.metric],
              query.summary.column,
              query.summary.groupBy &&
                t("database-explorer.group") + " " + query.summary.groupBy,
            ]
              .filter(Boolean)
              .join(" "),
            openSummary,
            () => update({ summary: undefined, sorts: [] }),
            "summary"
          )}
        {!query.summary &&
          query.columns.length > 0 &&
          chip(
            t("database.columns") +
              " " +
              query.columns.length +
              "/" +
              options.length,
            openColumns,
            () => update({ columns: [] }),
            "columns"
          )}
        {(query.filters.length > 0 ||
          query.summary ||
          query.sorts.length > 0 ||
          query.columns.length > 0) && (
          <Button
            size="sm"
            appearance="secondary"
            onClick={() => {
              setPanel(undefined);
              onChange(initialQuery);
            }}
          >
            <RotateCcw />
            {t("common.reset")}
          </Button>
        )}
      </div>
      {panel && (
        <div className="flex flex-wrap items-center gap-2 rounded-sm border border-control-border p-3">
          {panel === "filter" && (
            <>
              <Combobox
                size="sm"
                className="w-48"
                options={options}
                value={filter.column}
                clearable={false}
                onChange={(column) =>
                  setFilter({ column, operator: "eq", value: "" })
                }
              />
              <Combobox
                size="sm"
                className="w-40"
                options={operators.map((value) => ({
                  value,
                  label: labels[value],
                }))}
                value={filter.operator}
                clearable={false}
                onChange={(operator) =>
                  setFilter({
                    ...filter,
                    operator: operator as Filter["operator"],
                  })
                }
              />
              {needsValue &&
                (kind === "boolean" ? (
                  <Combobox
                    size="sm"
                    className="w-32"
                    options={["true", "false"].map((value) => ({
                      label: value,
                      value,
                    }))}
                    value={filter.value || "true"}
                    clearable={false}
                    onChange={(value) => setFilter({ ...filter, value })}
                  />
                ) : (
                  <Input
                    size="sm"
                    className="max-w-xs"
                    aria-label={t("common.value")}
                    placeholder={type || t("common.value")}
                    value={filter.value}
                    aria-invalid={invalidNumber && !!filter.value}
                    onChange={(e) =>
                      setFilter({ ...filter, value: e.target.value })
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing)
                        apply();
                    }}
                  />
                ))}
              {invalidNumber && filter.value && (
                <span role="alert" className="text-xs text-error">
                  {t("database-explorer.invalid-number")}
                </span>
              )}
            </>
          )}
          {panel === "summary" && (
            <>
              <Combobox
                size="sm"
                className="w-48"
                options={Object.entries(metrics).map(([value, label]) => ({
                  value,
                  label,
                  disabled: value !== "count" && !numeric.length,
                }))}
                value={summary.metric}
                clearable={false}
                onChange={(metric) =>
                  setSummary({
                    ...summary,
                    metric: metric as Summary["metric"],
                    column:
                      metric === "count"
                        ? ""
                        : summary.column || numeric[0].value,
                  })
                }
              />
              {summary.metric !== "count" && (
                <Combobox
                  size="sm"
                  className="w-48"
                  options={numeric}
                  value={summary.column}
                  clearable={false}
                  onChange={(column) => setSummary({ ...summary, column })}
                />
              )}
              <span className="text-sm text-control-light">
                {t("database-explorer.group")}
              </span>
              <Combobox
                size="sm"
                className="w-48"
                options={options}
                placeholder={t("common.all")}
                value={summary.groupBy}
                clearable
                onChange={(groupBy) => setSummary({ ...summary, groupBy })}
              />
            </>
          )}
          {panel === "columns" && (
            <>
              <div className="grid w-full max-h-48 grid-cols-2 gap-2 overflow-auto p-1 sm:grid-cols-3 lg:grid-cols-4">
                {options.map(({ value }) => (
                  <label
                    key={value}
                    className="flex min-w-0 cursor-pointer items-center gap-2 text-sm"
                  >
                    <Checkbox
                      size="sm"
                      checked={columns.includes(value)}
                      onCheckedChange={(checked) =>
                        setColumns(
                          checked
                            ? [...columns, value]
                            : columns.filter((c) => c !== value)
                        )
                      }
                    />
                    <span className="truncate" title={value}>
                      {value}
                    </span>
                  </label>
                ))}
              </div>
              <Button
                appearance="secondary"
                size="sm"
                onClick={() => setColumns(options.map((c) => c.value))}
              >
                {t("common.select-all")}
              </Button>
              <Button
                appearance="secondary"
                size="sm"
                onClick={() => setColumns([])}
              >
                {t("common.deselect-all")}
              </Button>
            </>
          )}
          <Button
            size="sm"
            disabled={
              (panel === "filter" && invalidNumber) ||
              (panel === "columns" && !columns.length)
            }
            onClick={apply}
          >
            {t("database-explorer.apply")}
          </Button>
          <Button
            size="sm"
            appearance="secondary"
            onClick={() => setPanel(undefined)}
          >
            {t("common.cancel")}
          </Button>
        </div>
      )}
    </>
  );
}
