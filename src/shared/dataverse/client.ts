// Dataverse Web API calls, using the user's existing browser sign-in.
//
// Two ways to send a request, tried in this order:
//  1. Inside an open tab of the same org (a model-driven app). The request is
//     same-origin there, so the sign-in cookie always applies.
//  2. Through the service worker (see shared/top-fetch). The worker is in no page, so its
//     requests carry the sign-in like a tab does. A frame inside a maker portal cannot rely
//     on that cookie itself: third-party cookie blocking strips it from a cross-site request.

export const API_PATH = "/api/data/v9.2/";

export class SignInNeeded extends Error {
  readonly orgUrl: string;
  constructor(orgUrl: string) {
    super(`Open ${new URL(orgUrl).hostname} in a tab and sign in, then try again.`);
    this.orgUrl = new URL(orgUrl).origin;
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

import { topFetch } from "../top-fetch";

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

type Req = { method: "GET" | "PATCH" | "POST"; body?: string; headers?: Record<string, string> };

async function viaTab(tabId: number, url: string, req: Req): Promise<Raw> {
  const [res] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [url, req.method, { ...HEADERS, ...req.headers }, req.body ?? null],
    func: async (u: string, method: string, headers: Record<string, string>, body: string | null) => {
      const r = await fetch(u, { method, credentials: "include", headers, body });
      return { ok: r.ok, status: r.status, text: await r.text(), redirected: r.redirected };
    },
  });
  if (!res?.result) throw new DataverseError("The org tab did not answer");
  return res.result as Raw;
}

async function direct(url: string, req: Req): Promise<Raw> {
  return topFetch(url, { method: req.method, headers: { ...HEADERS, ...req.headers }, body: req.body });
}

async function send(orgUrl: string, path: string, req: Req): Promise<Raw> {
  const url = `${orgUrl}${API_PATH}${path}`;
  const tabId = await orgTab(orgUrl);
  const raw = tabId !== undefined ? await viaTab(tabId, url, req) : await direct(url, req);
  if (raw.redirected || raw.status === 401 || raw.status === 0) throw new SignInNeeded(orgUrl);
  if (!raw.ok) throw new DataverseError(errorMessage(raw), raw.status);
  return raw;
}

/** Asks for every annotation, not just formatted values: lookups then say which table they point at. */
export const ALL_ANNOTATIONS = { Prefer: 'odata.include-annotations="*"' };

/** GET a Web API path (relative to /api/data/v9.2/) and parse the JSON. */
export async function dvGet<T>(orgUrl: string, path: string, headers?: Record<string, string>): Promise<T> {
  const raw = await send(orgUrl, path, { method: "GET", headers });
  try {
    return JSON.parse(raw.text) as T;
  } catch {
    throw new SignInNeeded(orgUrl); // an HTML sign-in page instead of JSON
  }
}

/** PATCH an existing row. If-Match: * stops it from creating a row that isn't there. */
export async function dvUpdate(orgUrl: string, path: string, body: unknown): Promise<void> {
  await send(orgUrl, path, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json; charset=utf-8", "If-Match": "*" },
  });
}

/** POST a new row and return the columns asked for in `select`. */
export async function dvCreate<T>(orgUrl: string, entitySet: string, body: unknown, select: string): Promise<T> {
  const raw = await send(orgUrl, `${entitySet}?$select=${select}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json; charset=utf-8", Prefer: "return=representation" },
  });
  return JSON.parse(raw.text) as T;
}

/** Call an unbound Web API action, e.g. AddSolutionComponent. */
export async function dvAction(orgUrl: string, action: string, body: unknown): Promise<void> {
  await send(orgUrl, action, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/** Call an unbound Web API action that answers with a value, e.g. GetAutoNumberSeed. */
export async function dvActionResult<T>(orgUrl: string, action: string, body: unknown): Promise<T> {
  const raw = await send(orgUrl, action, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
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

// ---------- connection references ----------

export type ConnectionReference = {
  id: string;
  logicalName: string;
  displayName: string;
  /** e.g. /providers/Microsoft.PowerApps/apis/shared_commondataserviceforapps */
  connectorId: string;
  /** Empty when the reference has no connection set yet. */
  connectionId: string | null;
  owner: string;
};

type ConnRefRow = {
  connectionreferenceid: string;
  connectionreferencelogicalname: string;
  connectionreferencedisplayname: string | null;
  connectorid: string | null;
  connectionid: string | null;
  "_ownerid_value@OData.Community.Display.V1.FormattedValue"?: string;
};

const SAFE_NAME = /^[A-Za-z0-9_]+$/;

/** All connection references in the environment for one connector, e.g. shared_commondataserviceforapps. */
export async function listConnectionReferences(orgUrl: string, apiName: string): Promise<ConnectionReference[]> {
  if (!SAFE_NAME.test(apiName)) throw new DataverseError(`Not a connector name: ${apiName}`);
  const res = await dvGet<{ value: ConnRefRow[] }>(
    orgUrl,
    "connectionreferences?$select=connectionreferenceid,connectionreferencelogicalname,connectionreferencedisplayname,connectorid,connectionid,_ownerid_value" +
      `&$filter=endswith(connectorid,'/${apiName}') and statecode eq 0&$orderby=connectionreferencedisplayname`,
  );
  return res.value.map((r) => ({
    id: r.connectionreferenceid,
    logicalName: r.connectionreferencelogicalname,
    displayName: r.connectionreferencedisplayname || r.connectionreferencelogicalname,
    connectorId: r.connectorid ?? "",
    connectionId: r.connectionid || null,
    owner: r["_ownerid_value@OData.Community.Display.V1.FormattedValue"] ?? "",
  }));
}

// ---------- flows and their owners ----------

/** Modern cloud flows (the ones Power Automate shows); 5 is the "Modern Flow" category. */
export const MODERN_FLOW_CATEGORY = 5;

export type FlowSummary = {
  /** The row id. */
  workflowId: string;
  /** The id a Power Automate URL uses, which is not always the row id. */
  urlId: string;
  name: string;
  /** 0 Off (draft), 1 On, 2 Suspended. */
  state: number;
  modifiedOn: string;
  owner: string;
  /** systemuser or team: a team-owned flow has no single person to ask. */
  ownerType: "user" | "team" | "";
};

type FlowOwnerRow = {
  workflowid: string;
  workflowidunique: string;
  name: string;
  statecode: number;
  modifiedon: string;
  "_ownerid_value@OData.Community.Display.V1.FormattedValue"?: string;
  "_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname"?: string;
};

/** Rows to summaries. Separate from the call so it can be tested without a tenant. */
export function toFlowSummaries(rows: FlowOwnerRow[]): FlowSummary[] {
  return rows
    .map((r) => ({
      workflowId: r.workflowid,
      urlId: r.workflowidunique || r.workflowid,
      name: r.name,
      state: r.statecode,
      modifiedOn: r.modifiedon,
      owner: r["_ownerid_value@OData.Community.Display.V1.FormattedValue"] ?? "",
      ownerType: (r["_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname"] === "team"
        ? "team"
        : r["_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname"]
          ? "user"
          : "") as FlowSummary["ownerType"],
    }))
    .sort((a, b) => a.owner.localeCompare(b.owner) || a.name.localeCompare(b.name));
}

/** Every cloud flow in the environment, with who owns it. */
export async function listFlowsWithOwners(orgUrl: string): Promise<FlowSummary[]> {
  // Only "*" brings the lookuplogicalname annotation that says whether the owner is a team.
  const res = await dvGet<{ value: FlowOwnerRow[] }>(
    orgUrl,
    "workflows?$select=workflowid,workflowidunique,name,statecode,modifiedon,_ownerid_value" +
      `&$filter=category eq ${MODERN_FLOW_CATEGORY}&$orderby=name&$top=5000`,
    ALL_ANNOTATIONS,
  );
  return toFlowSummaries(res.value);
}

/** Flows grouped by owner, most flows first. */
export function byOwner(flows: FlowSummary[]): { owner: string; ownerType: FlowSummary["ownerType"]; flows: FlowSummary[] }[] {
  const map = new Map<string, { owner: string; ownerType: FlowSummary["ownerType"]; flows: FlowSummary[] }>();
  for (const f of flows) {
    const key = f.owner || "(no owner)";
    const g = map.get(key) ?? { owner: key, ownerType: f.ownerType, flows: [] };
    g.flows.push(f);
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.flows.length - a.flows.length || a.owner.localeCompare(b.owner));
}

// ---------- canvas apps and what they connect to ----------

export type AppConnection = {
  /** shared_sharepointonline, shared_office365, ... */
  connector: string;
  displayName: string;
  /** The names the app knows each data source by. */
  dataSources: string[];
  /** For SharePoint and similar: which site each list came from. */
  sets: { set: string; dataSources: string[] }[];
  tier: string;
  custom: boolean;
};

export type AppTable = { name: string; logicalName: string; entitySetName: string };

export type CanvasApp = {
  id: string;
  name: string;
  displayName: string;
  owner: string;
  modifiedOn: string;
  /** Power Apps stores the app version as the time it was published. */
  version: string;
  connections: AppConnection[];
  tables: AppTable[];
};

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** "/providers/microsoft.powerapps/apis/shared_sharepointonline" -> "shared_sharepointonline". */
function connectorOf(ref: Json): string {
  const id = typeof ref?.id === "string" ? ref.id : "";
  return /\/apis\/([^/]+)$/i.exec(id)?.[1] ?? "";
}

/** The app's connections, from the canvasapp row's connectionreferences JSON. */
export function parseAppConnections(raw: string | null): AppConnection[] {
  if (!raw) return [];
  let refs: Json;
  try {
    refs = JSON.parse(raw) as Json;
  } catch {
    return [];
  }
  const out: AppConnection[] = [];
  for (const ref of Object.values(refs)) {
    const r = ref as Json;
    if (!r || typeof r !== "object") continue;
    const sets: AppConnection["sets"] = [];
    for (const [set, body] of Object.entries((r.dataSets ?? {}) as Json))
      sets.push({ set, dataSources: Object.keys((body as Json)?.dataSources ?? {}) });
    out.push({
      connector: connectorOf(r),
      displayName: typeof r.displayName === "string" ? r.displayName : connectorOf(r),
      dataSources: Array.isArray(r.dataSources) ? r.dataSources.map(String) : [],
      sets,
      tier: typeof r.apiTier === "string" ? r.apiTier : "",
      custom: r.isCustomApiConnection === true,
    });
  }
  return out.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** The Dataverse tables the app uses, from the canvasapp row's databasereferences JSON. */
export function parseAppTables(raw: string | null): AppTable[] {
  if (!raw) return [];
  let db: Json;
  try {
    db = JSON.parse(raw) as Json;
  } catch {
    return [];
  }
  const out: AppTable[] = [];
  for (const entry of Object.values(db))
    for (const [name, d] of Object.entries(((entry as Json)?.dataSources ?? {}) as Json))
      out.push({
        name,
        logicalName: String((d as Json)?.logicalName ?? ""),
        entitySetName: String((d as Json)?.entitySetName ?? ""),
      });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

type CanvasAppRow = {
  canvasappid: string;
  name: string;
  displayname: string;
  connectionreferences: string | null;
  databasereferences: string | null;
  lastmodifiedtime: string;
  appversion: string | null;
  "_ownerid_value@OData.Community.Display.V1.FormattedValue"?: string;
};

export function toCanvasApps(rows: CanvasAppRow[]): CanvasApp[] {
  return rows
    .map((r) => ({
      id: r.canvasappid,
      name: r.name,
      displayName: r.displayname || r.name,
      owner: r["_ownerid_value@OData.Community.Display.V1.FormattedValue"] ?? "",
      modifiedOn: r.lastmodifiedtime,
      version: r.appversion ?? "",
      connections: parseAppConnections(r.connectionreferences),
      tables: parseAppTables(r.databasereferences),
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Every canvas app in the environment, with the connections and tables it uses. */
export async function listCanvasApps(orgUrl: string): Promise<CanvasApp[]> {
  const res = await dvGet<{ value: CanvasAppRow[] }>(
    orgUrl,
    "canvasapps?$select=canvasappid,name,displayname,connectionreferences,databasereferences,lastmodifiedtime,appversion,_ownerid_value&$top=5000",
  );
  return toCanvasApps(res.value);
}
