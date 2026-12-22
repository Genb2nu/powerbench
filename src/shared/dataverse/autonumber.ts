// Autonumber seeds: which columns have one, what it is set to, and setting it.
//
// GetAutoNumberSeed and SetAutoNumberSeed are both Web API *actions*, so even the read is a POST.
// GetAutoNumberSeed is documented as "the value set as the seed", which is not promised to
// follow the numbers handed out since. So the highest number already on the rows is looked up
// too, and warnings use both. GetNextAutoNumberValue would name the next number, but its
// documentation doesn't say whether asking uses that number up, and reading must change nothing.

import { DataverseError, dvAction, dvActionResult, dvGet, type TableInfo } from "./client";

export type AutonumberColumn = {
  /** table.column, unique in the environment. */
  key: string;
  table: string;
  tableName: string;
  entitySetName: string;
  column: string;
  columnName: string;
  /** e.g. AWD-{SEQNUM:5} */
  format: string;
};

type Label = { UserLocalizedLabel?: { Label?: string } | null };
export type AutonumberDefinition = {
  LogicalName: string;
  EntitySetName: string | null;
  DisplayName?: Label;
  Attributes?: { LogicalName: string; DisplayName?: Label; AutoNumberFormat?: string | null }[];
};

const SEQNUM = /\{SEQNUM(?::(\d+))?\}/i;
const PLACEHOLDER = /\{(SEQNUM|RANDSTRING|DATETIMEUTC)(?::([^}]*))?\}/gi;

/** Columns whose format has a sequence: a format of only random text or dates has no use for a seed. */
export function toAutonumberColumns(defs: AutonumberDefinition[]): AutonumberColumn[] {
  const out: AutonumberColumn[] = [];
  for (const d of defs) {
    if (!d.EntitySetName) continue;
    for (const a of d.Attributes ?? []) {
      if (!a.AutoNumberFormat || !SEQNUM.test(a.AutoNumberFormat)) continue;
      out.push({
        key: `${d.LogicalName}.${a.LogicalName}`,
        table: d.LogicalName,
        tableName: d.DisplayName?.UserLocalizedLabel?.Label || d.LogicalName,
        entitySetName: d.EntitySetName,
        column: a.LogicalName,
        columnName: a.DisplayName?.UserLocalizedLabel?.Label || a.LogicalName,
        format: a.AutoNumberFormat,
      });
    }
  }
  return out.sort((a, b) => a.tableName.localeCompare(b.tableName) || a.columnName.localeCompare(b.columnName));
}

export async function listAutonumberColumns(orgUrl: string): Promise<AutonumberColumn[]> {
  const query = (filter: string) =>
    dvGet<{ value: AutonumberDefinition[] }>(
      orgUrl,
      "EntityDefinitions?$select=LogicalName,EntitySetName,DisplayName" +
        `&$expand=Attributes($select=LogicalName,DisplayName,AutoNumberFormat;$filter=${filter})`,
    );
  try {
    return toAutonumberColumns((await query("AutoNumberFormat ne null")).value);
  } catch (err) {
    // Definition queries support fewer filters than rows do: fall back to every text column.
    if (!(err instanceof DataverseError) || (err.status !== 400 && err.status !== 501)) throw err;
    return toAutonumberColumns((await query("AttributeType eq Microsoft.Dynamics.CRM.AttributeTypeCode'String'")).value);
  }
}

export function columnsOfTables(columns: AutonumberColumn[], tables: TableInfo[]): AutonumberColumn[] {
  const names = new Set(tables.map((t) => t.logicalName));
  return columns.filter((c) => names.has(c.table));
}

// ---------- formats ----------

/** What a number looks like in a format. Random characters show as ?, dates as their pattern. */
export function formatExample(format: string, n: number): string {
  return format.replace(PLACEHOLDER, (_all, kind: string, arg: string | undefined) => {
    if (/seqnum/i.test(kind)) return String(n).padStart(Number(arg) || 1, "0");
    return /randstring/i.test(kind) ? "?".repeat(Number(arg) || 1) : (arg ?? "date");
  });
}

/** The sequence number inside a column's value, or null when the value doesn't follow the format. */
export function sequenceIn(format: string, value: string): number | null {
  let pattern = "";
  let last = 0;
  let captured = false;
  for (const m of format.matchAll(PLACEHOLDER)) {
    pattern += escapeRegExp(format.slice(last, m.index));
    last = m.index + m[0].length;
    const arg = m[2] ?? "";
    if (/seqnum/i.test(m[1]!)) {
      pattern += captured ? "\\d+" : "(\\d+)";
      captured = true;
    } else if (/randstring/i.test(m[1]!)) pattern += `[A-Za-z0-9]{${Number(arg) || 1}}`;
    // Only date patterns that always print the same length: a guess could cut the number in two.
    else if (/^(?:yyyy|yy|MM|dd|HH|hh|mm|ss|[-_/:. ])+$/.test(arg) && arg.length > 1) pattern += `.{${arg.length}}`;
    else return null;
  }
  pattern += escapeRegExp(format.slice(last));
  const hit = new RegExp(`^${pattern}$`).exec(value);
  const n = hit?.[1] === undefined ? NaN : Number(hit[1]);
  return Number.isSafeInteger(n) ? n : null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function highestSequence(format: string, values: unknown[]): number | null {
  let max: number | null = null;
  for (const v of values) {
    const n = typeof v === "string" ? sequenceIn(format, v) : null;
    if (n !== null && (max === null || n > max)) max = n;
  }
  return max;
}

// ---------- new values ----------

/** A typed seed: digits, with spaces or commas between them allowed. Undefined for blank, null when not valid. */
export function parseSeed(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const digits = t.replace(/[\s,]/g, "");
  const n = /^\d+$/.test(digits) ? Number(digits) : NaN;
  return Number.isSafeInteger(n) ? n : null;
}

/** The highest number found on rows; "none" when no row has one, "unknown" when it couldn't be checked. */
export type HighestUsed = number | "none" | "unknown";
export type SeedReading = { seed: number; highest: HighestUsed };

const showNumber = (n: number) => n.toLocaleString("en-US").replace(/,/g, "\u202f");
export { showNumber };

/** The first number after everything known to be used. Null when the rows couldn't be checked. */
export function nextFree(r: SeedReading): number | null {
  if (r.highest === "unknown") return null;
  return r.highest === "none" ? r.seed : Math.max(r.seed, r.highest + 1);
}

/** Why a new seed may repeat numbers, or null when nothing suggests it. */
export function seedWarning(r: SeedReading, next: number): string | null {
  if (typeof r.highest === "number" && next <= r.highest)
    return `Rows already use numbers up to ${showNumber(r.highest)}, so new rows can repeat them.`;
  if (next < r.seed) return `Lower than the current seed (${showNumber(r.seed)}). Numbers in between may already be used, so new rows can repeat them.`;
  if (r.highest === "unknown") return "Powerbench couldn't check the numbers on existing rows, so this one may already be used.";
  return null;
}

// ---------- calls ----------

const LOOK_AT = 50;

async function highestUsed(orgUrl: string, c: AutonumberColumn): Promise<HighestUsed> {
  // Sorting by the column is a text sort and by date misses imported numbers, so look at both ends.
  const read = (order: string) =>
    dvGet<{ value: Record<string, unknown>[] }>(
      orgUrl,
      `${c.entitySetName}?$select=${c.column}&$filter=${c.column} ne null&$orderby=${order} desc&$top=${LOOK_AT}`,
    );
  const results = await Promise.allSettled([read(c.column), read("createdon")]);
  const values = results.flatMap((r) => (r.status === "fulfilled" ? r.value.value.map((row) => row[c.column]) : []));
  const max = highestSequence(c.format, values);
  if (max !== null) return max;
  return values.length === 0 && results.every((r) => r.status === "fulfilled") ? "none" : "unknown";
}

async function getSeed(orgUrl: string, c: AutonumberColumn): Promise<number> {
  const res = await dvActionResult<{ AutoNumberSeedValue?: number | string }>(orgUrl, "GetAutoNumberSeed", {
    EntityName: c.table,
    AttributeName: c.column,
  });
  const n = Number(res.AutoNumberSeedValue ?? NaN);
  if (!Number.isFinite(n)) throw new DataverseError("Dataverse didn't say what the seed is.");
  return n;
}

export async function readSeed(orgUrl: string, c: AutonumberColumn): Promise<SeedReading> {
  const [seed, highest] = await Promise.all([getSeed(orgUrl, c), highestUsed(orgUrl, c)]);
  return { seed, highest };
}

/** Sets the seed, then reads it back. Null when it was set but couldn't be read back. */
export async function writeSeed(orgUrl: string, c: AutonumberColumn, value: number): Promise<number | null> {
  await dvAction(orgUrl, "SetAutoNumberSeed", { EntityName: c.table, AttributeName: c.column, Value: value });
  return getSeed(orgUrl, c).catch(() => null);
}

/** Runs `work` over the items, a few at a time, so a long list doesn't hit Dataverse all at once. */
export async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}
