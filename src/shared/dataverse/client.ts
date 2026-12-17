// Read-only Dataverse Web API calls, using the user's existing browser sign-in.
//
// Two ways to send a request, tried in this order:
//  1. Inside an open tab of the same org (a model-driven app). The request is
//     same-origin there, so the sign-in cookie always applies.
//  2. Straight from the extension, with cookies, relying on the host permission
//     for *.dynamics.com. Whether the cookie is sent this way is still to be
//     confirmed on a real tenant (auth spike); if not, the error says to open the org.

export const API_PATH = "/api/data/v9.2/";

export class SignInNeeded extends Error {
  constructor(orgUrl: string) {
    super(`Open ${new URL(orgUrl).hostname} in a tab and sign in, then try again.`);
  }
}

export class DataverseError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type Raw = { ok: boolean; status: number; text: string; redirected: boolean };

const HEADERS = {
  Accept: "application/json",
  "OData-MaxVersion": "4.0",
  "OData-Version": "4.0",
  Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"',
};

async function orgTab(orgUrl: string): Promise<number | undefined> {
  const tabs = await chrome.tabs.query({ url: `${orgUrl}/*` });
  return tabs.find((t) => t.status === "complete")?.id ?? tabs[0]?.id;
}

async function viaTab(tabId: number, url: string): Promise<Raw> {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [url, HEADERS],
    func: async (u: string, headers: Record<string, string>) => {
      const r = await fetch(u, { credentials: "include", headers });
      return { ok: r.ok, status: r.status, text: await r.text(), redirected: r.redirected };
    },
  });
  if (!res?.result) throw new DataverseError("The org tab did not answer");
  return res.result as Raw;
}

async function direct(url: string): Promise<Raw> {
  const r = await fetch(url, { credentials: "include", headers: HEADERS, redirect: "manual" });
  return { ok: r.ok, status: r.status, text: r.type === "opaqueredirect" ? "" : await r.text(), redirected: r.type === "opaqueredirect" };
}

/** GET a Web API path (relative to /api/data/v9.2/) and parse the JSON. */
export async function dvGet<T>(orgUrl: string, path: string): Promise<T> {
  const url = `${orgUrl}${API_PATH}${path}`;
  const tabId = await orgTab(orgUrl);
  const raw = tabId !== undefined ? await viaTab(tabId, url) : await direct(url);
  if (raw.redirected || raw.status === 401 || raw.status === 0) throw new SignInNeeded(orgUrl);
  if (!raw.ok) throw new DataverseError(errorMessage(raw), raw.status);
  try {
    return JSON.parse(raw.text) as T;
  } catch {
    throw new SignInNeeded(orgUrl); // an HTML sign-in page instead of JSON
  }
}

function errorMessage(raw: Raw): string {
  try {
    const body = JSON.parse(raw.text) as { error?: { message?: string } };
    if (body.error?.message) return `Dataverse ${raw.status}: ${body.error.message}`;
  } catch {
    /* not JSON */
  }
  return `Dataverse answered ${raw.status}`;
}

// ---------- the calls the API viewer needs ----------

export type Solution = { solutionid: string; friendlyname: string; uniquename: string; ismanaged: boolean };

export type TableInfo = {
  metadataId: string;
  logicalName: string;
  entitySetName: string;
  displayName: string;
  primaryId: string;
  primaryName: string | null;
};

type EntityDefinition = {
  MetadataId: string;
  LogicalName: string;
  EntitySetName: string | null;
  PrimaryIdAttribute: string;
  PrimaryNameAttribute: string | null;
  DisplayName?: { UserLocalizedLabel?: { Label?: string } | null };
};

export async function listSolutions(orgUrl: string): Promise<Solution[]> {
  const res = await dvGet<{ value: Solution[] }>(
    orgUrl,
    "solutions?$select=solutionid,friendlyname,uniquename,ismanaged&$filter=isvisible eq true&$orderby=friendlyname",
  );
  return res.value;
}

const tableCache = new Map<string, Promise<TableInfo[]>>();

/** Every table with a Web API entity set, cached per org for this panel session. */
export function listTables(orgUrl: string): Promise<TableInfo[]> {
  let p = tableCache.get(orgUrl);
  if (!p) {
    p = dvGet<{ value: EntityDefinition[] }>(
      orgUrl,
      "EntityDefinitions?$select=MetadataId,LogicalName,EntitySetName,PrimaryIdAttribute,PrimaryNameAttribute,DisplayName",
    ).then((res) => toTables(res.value));
    p.catch(() => tableCache.delete(orgUrl));
    tableCache.set(orgUrl, p);
  }
  return p;
}

export function toTables(defs: EntityDefinition[]): TableInfo[] {
  return defs
    .filter((d) => d.EntitySetName)
    .map((d) => ({
      metadataId: d.MetadataId.toLowerCase(),
      logicalName: d.LogicalName,
      entitySetName: d.EntitySetName!,
      displayName: d.DisplayName?.UserLocalizedLabel?.Label || d.LogicalName,
      primaryId: d.PrimaryIdAttribute,
      primaryName: d.PrimaryNameAttribute,
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Tables that belong to a solution (solution components of type 1, Entity). */
export async function listSolutionTables(orgUrl: string, solutionId: string): Promise<TableInfo[]> {
  const [components, tables] = await Promise.all([
    dvGet<{ value: { objectid: string }[] }>(
      orgUrl,
      `solutioncomponents?$select=objectid&$filter=_solutionid_value eq ${solutionId} and componenttype eq 1`,
    ),
    listTables(orgUrl),
  ]);
  return tablesInSolution(tables, components.value.map((c) => c.objectid));
}

export function tablesInSolution(tables: TableInfo[], objectIds: string[]): TableInfo[] {
  const ids = new Set(objectIds.map((id) => id.toLowerCase()));
  return tables.filter((t) => ids.has(t.metadataId));
}

/** The ready-to-use Web API URL for browsing a table's records. */
export function recordsUrl(orgUrl: string, t: TableInfo, top = 50): string {
  const cols = [t.primaryName, "modifiedon"].filter(Boolean).join(",");
  return `${orgUrl}${API_PATH}${t.entitySetName}?$select=${cols}&$top=${top}`;
}

export type Records = { value: Record<string, unknown>[] };

export async function getRecords(url: string, orgUrl: string): Promise<Records> {
  if (!url.startsWith(`${orgUrl}${API_PATH}`)) throw new DataverseError(`The URL must start with ${orgUrl}${API_PATH}`);
  return dvGet<Records>(orgUrl, url.slice(orgUrl.length + API_PATH.length));
}

/** Column names to show for a page of records: skip OData annotations. */
export function recordColumns(rows: Record<string, unknown>[]): string[] {
  const cols: string[] = [];
  for (const row of rows.slice(0, 20))
    for (const k of Object.keys(row)) if (!k.includes("@") && !cols.includes(k)) cols.push(k);
  return cols;
}

/** A cell's display text: the formatted value when Dataverse sends one. */
export function cellText(row: Record<string, unknown>, col: string): string {
  const formatted = row[`${col}@OData.Community.Display.V1.FormattedValue`];
  const v = formatted ?? row[col];
  if (v === null || v === undefined) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
