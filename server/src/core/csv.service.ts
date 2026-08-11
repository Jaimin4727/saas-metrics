import { PluginError } from "../errors.js";
import {
  MAX_CELL_LEN,
  MAX_COLUMNS,
  MAX_CSV_BYTES,
  MAX_ROWS,
  MAPPING_TARGETS,
  type AnalyzeCsvInput,
  type AnalyzeCsvResult,
  type ColumnMapping,
  type MappingTarget,
} from "../types.js";

/**
 * Deterministic, defensive CSV handling. The parser is a small RFC-4180 state
 * machine — it correctly handles quoted fields, embedded commas/newlines, and
 * escaped quotes ("") — never a naive `split(",")` that a crafted cell can
 * break (§S CSV notes). Rows, columns, cell length, and total bytes are all
 * capped before any work (§S item 1).
 */

/** Parse CSV text into a header row plus data rows (arrays of strings). */
export function parseCsv(csvText: string): { header: string[]; rows: string[][] } {
  if (csvText.length > MAX_CSV_BYTES) {
    throw new PluginError("LIMIT_EXCEEDED", "CSV exceeds the size limit.");
  }

  const rows: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  let sawAnyChar = false;

  const pushField = () => {
    if (field.length > MAX_CELL_LEN) {
      throw new PluginError("LIMIT_EXCEEDED", "A CSV cell exceeds the length limit.");
    }
    record.push(field);
    field = "";
    if (record.length > MAX_COLUMNS) {
      throw new PluginError("LIMIT_EXCEEDED", "Too many columns in a CSV row.");
    }
  };
  const pushRecord = () => {
    pushField();
    rows.push(record);
    record = [];
    if (rows.length > MAX_ROWS + 1) {
      throw new PluginError("LIMIT_EXCEEDED", "Too many rows in the CSV.");
    }
  };

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    sawAnyChar = true;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i++; // consume the escaped quote
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      pushField();
    } else if (ch === "\n") {
      pushRecord();
    } else if (ch === "\r") {
      // Handle CRLF and lone CR; the LF (if any) is consumed on the next loop.
      if (csvText[i + 1] === "\n") i++;
      pushRecord();
    } else {
      field += ch;
    }
  }
  // Flush a trailing field/record if the file did not end with a newline.
  if (field.length > 0 || record.length > 0 || (sawAnyChar && rows.length === 0)) {
    pushRecord();
  }

  const [header, ...dataRows] = rows;
  return { header: header ?? [], rows: dataRows };
}

// Header-name heuristics → target field. Anchored, case-insensitive, cheap.
const HEURISTICS: Array<[MappingTarget, RegExp]> = [
  ["customer_id", /^(customer[_\s-]?id|account[_\s-]?id|user[_\s-]?id|customer|account)$/i],
  ["mrr", /^(mrr|monthly[_\s-]?recurring[_\s-]?revenue)$/i],
  ["amount", /^(amount|revenue|value|price|subtotal)$/i],
  ["plan", /^(plan|tier|package|subscription[_\s-]?plan)$/i],
  ["status", /^(status|state|active)$/i],
  ["signup_date", /^(signup[_\s-]?date|start[_\s-]?date|created[_\s-]?at|created|joined)$/i],
  ["churn_date", /^(churn[_\s-]?date|cancel(?:ed|led)?[_\s-]?date|canceled[_\s-]?at|end[_\s-]?date)$/i],
];

/** Suggest a target field for a column header, if one matches. */
function suggestTarget(header: string): MappingTarget | undefined {
  const trimmed = header.trim();
  for (const [target, re] of HEURISTICS) {
    if (re.test(trimmed)) return target;
  }
  return undefined;
}

export function analyzeCsv(input: AnalyzeCsvInput): AnalyzeCsvResult {
  const warnings: string[] = [];
  const { header, rows } = parseCsv(input.csvText);

  const columns = header.map((h) => h.trim());
  if (columns.length === 0) {
    warnings.push("No header row detected — the first line is treated as column names.");
  }

  // Build a suggested mapping; the first column that matches a target wins so a
  // target is never assigned twice.
  const suggestedMapping: ColumnMapping = {};
  const used = new Set<MappingTarget>();
  for (const col of columns) {
    const target = suggestTarget(col);
    if (target && !used.has(target)) {
      suggestedMapping[target] = col;
      used.add(target);
    }
  }

  for (const required of ["mrr", "amount"] as const) {
    // At least one revenue column is needed to derive MRR.
    if (suggestedMapping.mrr || suggestedMapping.amount) break;
    if (required === "amount") {
      warnings.push("No MRR or amount column detected — map one manually to compute revenue metrics.");
    }
  }

  void MAPPING_TARGETS; // referenced for documentation of the allowlist source.

  return { columns, suggestedMapping, rowCount: rows.length, warnings };
}

/**
 * Turn parsed rows into safe records keyed only by the mapped target fields.
 * Records are built with `Object.create(null)` and only allowlisted keys are
 * ever assigned, so a malicious header can never inject `__proto__` etc.
 */
export function mapRows(
  header: string[],
  rows: string[][],
  mapping: ColumnMapping,
): Array<Record<MappingTarget, string>> {
  const trimmed = header.map((h) => h.trim());
  const colIndex = new Map<string, number>();
  trimmed.forEach((h, i) => {
    if (!colIndex.has(h)) colIndex.set(h, i);
  });

  // Resolve each mapped target to a concrete column index once.
  const targetToIndex: Array<[MappingTarget, number]> = [];
  for (const target of MAPPING_TARGETS) {
    const col = mapping[target];
    if (col === undefined) continue;
    const idx = colIndex.get(col.trim());
    if (idx === undefined) {
      throw new PluginError(
        "VALIDATION_ERROR",
        `Mapping references column "${col}" which is not in the CSV header.`,
      );
    }
    targetToIndex.push([target, idx]);
  }

  return rows.map((row) => {
    const rec = Object.create(null) as Record<MappingTarget, string>;
    for (const [target, idx] of targetToIndex) {
      rec[target] = (row[idx] ?? "").trim();
    }
    return rec;
  });
}
