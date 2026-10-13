import { Button, ButtonGroup, Callout, Checkbox, InputGroup, Intent, NonIdealState, PopoverNext, Tag } from "@blueprintjs/core";
import { Cell, Column, Table2 } from "@blueprintjs/table";
import { useDeferredValue, useMemo, useState } from "react";
import { ErrorState, LoadingState, Page, Panel, UpdatedAt } from "../components/ui";
import { apiGet } from "../lib/api";
import type { LogRow, LogsResponse } from "../lib/types";
import { useApi } from "../lib/useApi";
import "./Logs.css";

// Column indexes into a LogRow.
const EVENT_COL = 6;
const DATE_COL = 7;
const MAX_OPTIONS = 300;

interface ColumnDef {
  label: string;
  width: number;
  mono?: boolean;
}

const pad = (value: number) => String(value).padStart(2, "0");

function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localLabel(date: Date): string {
  return (
    `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

/** Offset of the viewer's timezone right now, e.g. "UTC+2". */
function offsetLabel(): string {
  const minutes = -new Date().getTimezoneOffset();
  if (minutes === 0) return "UTC";
  const hours = Math.floor(Math.abs(minutes) / 60);
  const rest = Math.abs(minutes) % 60;
  return "UTC" + (minutes > 0 ? "+" : "-") + hours + (rest ? ":" + pad(rest) : "");
}

const asGerman = (iso: string) => iso.split("-").reverse().join(".");

/**
 * Timestamps are stored in UTC but shown in the viewer's local time. The date
 * filter compares the local calendar date so it agrees with what the table
 * shows. Both are computed once per row.
 */
interface Row {
  cells: LogRow;
  day: string;
  label: string;
  haystack: string;
}

function prepare(rows: LogRow[]): Row[] {
  return rows.map((cells) => {
    const parsed = new Date(cells[DATE_COL]);
    const valid = !Number.isNaN(parsed.getTime());
    return {
      cells,
      day: valid ? localDate(parsed) : cells[DATE_COL].slice(0, 10),
      label: valid ? localLabel(parsed) : cells[DATE_COL],
      haystack: cells.join("\u0001").toLowerCase(),
    };
  });
}

interface Filters {
  /** null = no filter on that column, otherwise the allowed values */
  selected: (Set<string> | null)[];
  dateFrom: string;
  dateTo: string;
  search: string;
}

const NO_FILTERS: Filters = { selected: Array(DATE_COL).fill(null), dateFrom: "", dateTo: "", search: "" };

/** Does the row pass every filter except the one on `except` (and the search box, which is global)? */
function passes(row: Row, f: Filters, except: number): boolean {
  if (f.search && !row.haystack.includes(f.search)) return false;
  for (let i = 0; i < DATE_COL; i++) {
    if (i === except) continue;
    const allowed = f.selected[i];
    if (allowed && !allowed.has(row.cells[i])) return false;
  }
  if (except !== DATE_COL) {
    if (f.dateFrom && row.day < f.dateFrom) return false;
    if (f.dateTo && row.day > f.dateTo) return false;
  }
  return true;
}

function hasFilter(f: Filters, column: number): boolean {
  return column === DATE_COL ? Boolean(f.dateFrom || f.dateTo) : f.selected[column] !== null;
}

/* ---------- Filter popovers ---------- */

/** Excel-style value picker. Options are counted over rows passing every *other* filter. */
function ListFilter(props: {
  label: string;
  column: number;
  rows: Row[];
  filters: Filters;
  onChange: (next: Set<string> | null) => void;
}) {
  const { column, rows, filters, onChange } = props;
  const [term, setTerm] = useState("");

  const options = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      if (!passes(row, filters, column)) continue;
      const value = row.cells[column];
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }, [rows, filters, column]);

  // Nothing ticked means "no filter on this column".
  const chosen = filters.selected[column] ?? new Set<string>();
  const needle = term.trim().toLowerCase();
  const visible = options.filter(([value]) => !needle || value.toLowerCase().includes(needle));

  function commit(next: Set<string>) {
    const everything = options.length > 0 && next.size === options.length;
    onChange(next.size === 0 || everything ? null : next);
  }

  return (
    <div className="logs-filter-panel">
      <div className="logs-filter-title">Filter: {props.label}</div>
      <InputGroup
        size="small"
        leftIcon="search"
        placeholder="Search values…"
        value={term}
        autoFocus
        onChange={(e) => setTerm(e.target.value)}
      />
      <ButtonGroup fill size="small" variant="minimal" className="logs-filter-actions">
        <Button
          text="Select all"
          onClick={() => {
            const next = new Set(chosen);
            visible.forEach(([v]) => next.add(v));
            commit(next);
          }}
        />
        <Button
          text="Select none"
          onClick={() => {
            const next = new Set(chosen);
            visible.forEach(([v]) => next.delete(v));
            commit(next);
          }}
        />
        <Button
          text="Clear filter"
          onClick={() => {
            setTerm("");
            onChange(null);
          }}
        />
      </ButtonGroup>
      <div className="logs-option-list">
        {visible.length === 0 && <div className="logs-option-note">No matching values</div>}
        {visible.slice(0, MAX_OPTIONS).map(([value, count]) => (
          <div key={value} className="logs-option">
            <Checkbox
              checked={chosen.has(value)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.currentTarget.checked) next.add(value);
                else next.delete(value);
                commit(next);
              }}
              labelElement={
                <span className="logs-option-label" title={value}>
                  {value === "" ? "(empty)" : value}
                </span>
              }
            />
            <span className="logs-option-count">{count}</span>
          </div>
        ))}
        {visible.length > MAX_OPTIONS && (
          <div className="logs-option-note">
            Showing first {MAX_OPTIONS} of {visible.length} values - use search to narrow down
          </div>
        )}
      </div>
      <div className="logs-option-note">Tick values to filter - nothing ticked shows everything.</div>
    </div>
  );
}

function DateFilter(props: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const { from, to, onChange } = props;
  const presets: [string, number][] = [
    ["Today", 0],
    ["Last 7 days", 6],
    ["Last 30 days", 29],
    ["Last 90 days", 89],
  ];
  return (
    <div className="logs-filter-panel">
      <div className="logs-filter-title">Filter: date range</div>
      <label className="logs-date-row">
        <span>From</span>
        <input type="date" className="bp6-input" value={from} onChange={(e) => onChange(e.target.value, to)} />
      </label>
      <label className="logs-date-row">
        <span>To</span>
        <input type="date" className="bp6-input" value={to} onChange={(e) => onChange(from, e.target.value)} />
      </label>
      <div className="logs-presets">
        {presets.map(([label, daysBack]) => (
          <Button
            key={label}
            size="small"
            text={label}
            onClick={() => {
              // Local dates, to match what the table and the filter compare.
              const now = new Date();
              onChange(localDate(new Date(now.getTime() - daysBack * 86400000)), localDate(now));
            }}
          />
        ))}
      </div>
      <ButtonGroup fill size="small" variant="minimal" className="logs-filter-actions">
        <Button text="Clear filter" onClick={() => onChange("", "")} />
      </ButtonGroup>
    </div>
  );
}

/* ---------- Page ---------- */

export function Logs() {
  const logs = useApi(() => apiGet<LogsResponse>("/api/logs"), []);
  const rows = useMemo(() => prepare(logs.data?.logs ?? []), [logs.data]);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);

  const columns: ColumnDef[] = useMemo(
    () => [
      { label: "User ID", width: 180, mono: true },
      { label: "Username", width: 150 },
      { label: "Display Name", width: 160 },
      { label: "Server Nickname", width: 190 },
      { label: "Channel ID", width: 180, mono: true },
      { label: "Channel Name", width: 170 },
      { label: "Event", width: 110 },
      { label: `Timestamp (${offsetLabel()})`, width: 180, mono: true },
    ],
    [],
  );

  const deferredFilters = useDeferredValue(filters);
  const filtered = useMemo(() => rows.filter((row) => passes(row, deferredFilters, -1)), [rows, deferredFilters]);

  function setColumn(column: number, value: Set<string> | null) {
    setFilters((f) => ({ ...f, selected: f.selected.map((s, i) => (i === column ? value : s)) }));
  }

  function clearColumn(column: number) {
    if (column === DATE_COL) setFilters((f) => ({ ...f, dateFrom: "", dateTo: "" }));
    else setColumn(column, null);
  }

  // Active filter chips, one per filtered column.
  const chips: { column: number; text: string }[] = [];
  columns.forEach((def, column) => {
    if (column === DATE_COL && (filters.dateFrom || filters.dateTo)) {
      chips.push({
        column,
        text: `${def.label}: ${filters.dateFrom ? asGerman(filters.dateFrom) : "…"} → ${filters.dateTo ? asGerman(filters.dateTo) : "…"}`,
      });
    } else if (column !== DATE_COL && filters.selected[column]) {
      const values = [...(filters.selected[column] as Set<string>)];
      chips.push({ column, text: `${def.label}: ${values.length <= 2 ? values.join(", ") : `${values.length} selected`}` });
    }
  });
  const anyFilter = chips.length > 0 || filters.search !== "";

  if (!logs.data) {
    return (
      <Page eyebrow="Audit" title="Join logs">
        {logs.error ? <ErrorState error={logs.error} onRetry={logs.reload} /> : <LoadingState />}
      </Page>
    );
  }

  const { total_rows, truncated, max_rows } = logs.data;

  function renderCell(column: number) {
    return (rowIndex: number) => {
      const row = filtered[rowIndex];
      if (!row) return <Cell />;
      const value = row.cells[column];
      if (column === DATE_COL) {
        return <Cell className="g-mono logs-cell">{row.label}</Cell>;
      }
      if (value === "") {
        // Display names are blank on rows logged before they were captured.
        return <Cell className="logs-cell logs-muted">-</Cell>;
      }
      if (column === EVENT_COL) {
        return <Cell className={`logs-cell logs-event is-${value}`}>{value}</Cell>;
      }
      return (
        <Cell className={`logs-cell ${columns[column].mono ? "g-mono" : ""}`} tooltip={value}>
          {value}
        </Cell>
      );
    };
  }

  function renderFilterButton(column: number) {
    const active = hasFilter(filters, column);
    const content =
      column === DATE_COL ? (
        <DateFilter
          from={filters.dateFrom}
          to={filters.dateTo}
          onChange={(dateFrom, dateTo) => setFilters((f) => ({ ...f, dateFrom, dateTo }))}
        />
      ) : (
        <ListFilter
          label={columns[column].label}
          column={column}
          rows={rows}
          filters={filters}
          onChange={(value) => setColumn(column, value)}
        />
      );
    return (
      <PopoverNext key={column} content={content} placement="bottom-start">
        <Button
          size="small"
          variant="outlined"
          icon="filter"
          text={columns[column].label}
          intent={active ? Intent.PRIMARY : Intent.NONE}
          active={active}
        />
      </PopoverNext>
    );
  }

  return (
    <Page
      eyebrow="Audit"
      title="Join logs"
      actions={
        <>
          <UpdatedAt at={logs.updatedAt} loading={logs.loading} />
          <Button icon="refresh" variant="minimal" onClick={logs.reload} aria-label="Reload logs" />
        </>
      }
    >
      {truncated && (
        <Callout intent={Intent.WARNING} icon="warning-sign" style={{ marginBottom: 12 }}>
          Showing the {max_rows.toLocaleString()} most recent of {total_rows.toLocaleString()} entries. Older rows are not loaded.
        </Callout>
      )}
      {logs.error && (
        <Callout intent={Intent.WARNING} icon="offline" style={{ marginBottom: 12 }}>
          Reload failed: {logs.error.message}. Showing the last loaded data.
        </Callout>
      )}

      <Panel
        title="Voice events"
        icon="history"
        flush
        actions={
          <span className="g-meta">
            {filtered.length.toLocaleString()} of {rows.length.toLocaleString()} rows
          </span>
        }
      >
        {rows.length === 0 ? (
          <NonIdealState icon="inbox" title="No log entries found" description="The database is empty." />
        ) : (
          <>
            <div className="logs-toolbar">
              <InputGroup
                className="logs-search"
                leftIcon="search"
                placeholder="Search all columns…"
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value.toLowerCase() }))}
              />
              <div className="logs-filter-buttons">{columns.map((_, column) => renderFilterButton(column))}</div>
              {chips.map((chip) => (
                <Tag key={chip.column} minimal intent={Intent.PRIMARY} className="logs-chip" onRemove={() => clearColumn(chip.column)}>
                  {chip.text}
                </Tag>
              ))}
              {anyFilter && (
                <Button size="small" variant="minimal" icon="filter-remove" text="Clear all" onClick={() => setFilters(NO_FILTERS)} />
              )}
            </div>
            {filtered.length === 0 ? (
              <NonIdealState icon="search" title="No rows match the current filters" />
            ) : (
              <div className="logs-table">
                <Table2
                  numRows={filtered.length}
                  columnWidths={columns.map((c) => c.width)}
                  enableRowHeader={false}
                  enableColumnResizing
                  defaultRowHeight={28}
                  cellRendererDependencies={[filtered]}
                >
                  {columns.map((def, column) => (
                    <Column
                      key={def.label}
                      name={def.label}
                      cellRenderer={renderCell(column)}
                    />
                  ))}
                </Table2>
              </div>
            )}
          </>
        )}
      </Panel>
    </Page>
  );
}
