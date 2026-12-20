// Connection references in a flow's JSON: which ones it uses, how many steps use each,
// and rewriting the flow so all steps for one connector use a single reference.
// Pure functions over the clientdata JSON, so they are easy to test.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type FlowRef = {
  /** Key inside properties.connectionReferences, e.g. "shared_commondataserviceforapps_1". */
  key: string;
  /** The Dataverse connection reference it points at, e.g. "cr_dataverse_svc". */
  logicalName: string | null;
  /** The connection it uses directly, when it isn't a reference (My flows), e.g. "shared-commondataser-123…". */
  connectionName?: string | null;
  /** Connector, e.g. "shared_commondataserviceforapps". */
  apiName: string;
  /** Number of triggers and actions that use this key. */
  uses: number;
};

/** "shared_commondataserviceforapps_1" -> "shared_commondataserviceforapps" when api.name is absent. */
function apiNameOf(key: string, ref: Json): string {
  if (typeof ref?.api?.name === "string") return ref.api.name;
  // Power Automate API shape (My flows): { id: "/providers/Microsoft.PowerApps/apis/shared_x", ... }
  const id = typeof ref?.id === "string" ? ref.id : typeof ref?.apiId === "string" ? ref.apiId : "";
  const fromId = /\/apis\/([^/]+)$/i.exec(id)?.[1];
  return fromId ?? key.replace(/[_-]\d+$/, "");
}

/** The reference's logical name, in solution format (connection.connectionReferenceLogicalName) or the API's (top level). */
function logicalNameOf(ref: Json): string | null {
  const n = ref?.connection?.connectionReferenceLogicalName ?? ref?.connectionReferenceLogicalName;
  return typeof n === "string" && n ? n : null;
}

/** Legacy ApiConnection steps name the key inside an expression like @parameters('$connections')['key']['connectionId']. */
const LEGACY = /\['([^']+)'\]\['connectionId'\]/;

/** Calls `visit` with every host object of a trigger or action in the definition. */
function eachHost(def: Json, visit: (host: Json) => void): void {
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(walk);
    const obj = node as Json;
    if (obj.host && typeof obj.host === "object") visit(obj.host);
    for (const v of Object.values(obj)) walk(v);
  };
  walk(def?.triggers);
  walk(def?.actions);
}

function hostKey(host: Json): string | null {
  if (typeof host.connectionName === "string") return host.connectionName;
  const legacy = typeof host.connection?.name === "string" ? LEGACY.exec(host.connection.name) : null;
  return legacy?.[1] ?? null;
}

/** A connection used directly (My flows), when the entry names one and no reference. */
function connectionNameOf(ref: Json): string | null {
  if (logicalNameOf(ref)) return null;
  const n = ref?.connectionName ?? ref?.connection?.name;
  return typeof n === "string" && n ? n : null;
}

/** The connector a step calls, from host.apiId ("/providers/Microsoft.PowerApps/apis/shared_x"). */
function hostApi(host: Json): string | null {
  const id = typeof host.apiId === "string" ? host.apiId : "";
  return /\/apis\/([^/]+)$/i.exec(id)?.[1] ?? null;
}

/** A step whose connectionName isn't a key in connectionReferences (left behind by edits from several people). */
export type DanglingStep = { key: string; apiName: string | null };

/** Steps naming a connection key the flow's connectionReferences doesn't list. */
export function danglingSteps(json: string): DanglingStep[] {
  const cd = JSON.parse(json) as Json;
  const refs = (cd.properties?.connectionReferences ?? {}) as Json;
  const out: DanglingStep[] = [];
  eachHost(cd.properties?.definition, (host) => {
    const k = hostKey(host);
    if (k && !(k in refs)) out.push({ key: k, apiName: hostApi(host) });
  });
  return out;
}

/**
 * Points every step whose key is missing from connectionReferences at a key that is there for
 * the same connector: `prefer` (apiName -> key) when given, else the connector's only key.
 * Steps it can't place (no key for that connector, or several and no preference) stay as they are.
 */
export function repairDangling(json: string, prefer: Record<string, string> = {}): { json: string; fixed: number; unresolved: DanglingStep[] } {
  const cd = JSON.parse(json) as Json;
  const refs = (cd.properties?.connectionReferences ?? {}) as Json;
  const keysByApi = new Map<string, string[]>();
  for (const r of readRefs(json)) keysByApi.set(r.apiName.toLowerCase(), [...(keysByApi.get(r.apiName.toLowerCase()) ?? []), r.key]);
  let fixed = 0;
  const unresolved: DanglingStep[] = [];
  eachHost(cd.properties?.definition, (host) => {
    const k = hostKey(host);
    if (!k || k in refs) return;
    const api = hostApi(host) ?? k.replace(/[_-]\d+$/, "");
    const options = keysByApi.get(api.toLowerCase()) ?? [];
    const pick = prefer[api] ?? prefer[api.toLowerCase()] ?? (options.length === 1 ? options[0] : undefined);
    if (!pick || !(pick in refs)) {
      unresolved.push({ key: k, apiName: hostApi(host) });
      return;
    }
    if (typeof host.connectionName === "string") host.connectionName = pick;
    else host.connection.name = String(host.connection.name).replace(`['${k}']`, `['${pick}']`);
    fixed++;
  });
  return { json: fixed ? JSON.stringify(cd, null, 2) : json, fixed, unresolved };
}

export function readRefs(json: string): FlowRef[] {
  const cd = JSON.parse(json) as Json;
  const refs = (cd.properties?.connectionReferences ?? {}) as Json;
  const uses = new Map<string, number>();
  eachHost(cd.properties?.definition, (host) => {
    const k = hostKey(host);
    if (k) uses.set(k, (uses.get(k) ?? 0) + 1);
  });
  return Object.entries(refs).map(([key, ref]) => ({
    key,
    logicalName: logicalNameOf(ref),
    apiName: apiNameOf(key, ref),
    uses: uses.get(key) ?? 0,
    ...(connectionNameOf(ref) ? { connectionName: connectionNameOf(ref) } : {}),
  }));
}

/** One Dataverse connection reference as the flow uses it: possibly under several keys. */
export type UsedReference = { logicalName: string | null; connectionName?: string | null; keys: string[]; uses: number };

export type ConnectorGroup = {
  apiName: string;
  /** The flow's keys for this connector. */
  refs: FlowRef[];
  /** Distinct references, merged across keys that point at the same one. */
  references: UsedReference[];
  /** True only when the connector's steps use two or more different references. */
  duplicate: boolean;
  /** True when some reference appears under more than one key (same reference, nothing to merge). */
  splitKeys: boolean;
};

export function groupByConnector(refs: FlowRef[]): ConnectorGroup[] {
  const map = new Map<string, FlowRef[]>();
  for (const r of refs) map.set(r.apiName, [...(map.get(r.apiName) ?? []), r]);
  return [...map].map(([apiName, list]) => {
    const byName = new Map<string, UsedReference>();
    for (const r of list) {
      // A key without a reference name is its own entry; names compare case-insensitively.
      // A plain connection (My flows) counts as one entry per connection.
      const id = r.logicalName ? r.logicalName.toLowerCase() : r.connectionName ? `conn:${r.connectionName.toLowerCase()}` : `key:${r.key}`;
      const u: UsedReference = byName.get(id) ?? { logicalName: r.logicalName, keys: [], uses: 0, ...(r.connectionName ? { connectionName: r.connectionName } : {}) };
      u.keys.push(r.key);
      u.uses += r.uses;
      byName.set(id, u);
    }
    const references = [...byName.values()];
    return { apiName, refs: list, references, duplicate: references.length > 1, splitKeys: references.some((u) => u.keys.length > 1) };
  });
}

export type RepointResult = {
  json: string;
  targetKey: string;
  /** Steps whose key changes (the reference may stay the same). */
  moved: number;
  /** Steps that end up on a different connection reference than before. */
  changed: number;
  /** The references steps move away from. */
  from: string[];
  removed: string[];
  /** Steps that named a key missing from connectionReferences and now point at a listed one. */
  fixed: number;
  /** Steps still naming a missing key (other connectors, ambiguous): saving these is refused. */
  unresolved: DanglingStep[];
};

/**
 * Points every step that uses `apiName` at one connection reference (`targetLogicalName`)
 * and removes the keys that are no longer used. Keeps the flow's own key naming.
 */
export function repoint(json: string, apiName: string, targetLogicalName: string): RepointResult {
  const cd = JSON.parse(json) as Json;
  const refs = cd.properties?.connectionReferences as Json | undefined;
  if (!refs) throw new Error("This flow has no connection references.");
  const group = readRefs(json).filter((r) => r.apiName === apiName);
  if (group.length === 0) throw new Error(`This flow doesn't use ${apiName}.`);

  // Reuse a key that already points at the target, else the first key of the group.
  const target = group.find((r) => r.logicalName === targetLogicalName) ?? group[0]!;
  const targetKey = target.key;
  const same = (n: string | null) => !!n && n.toLowerCase() === targetLogicalName.toLowerCase();
  const nameOf = new Map(group.map((r) => [r.key, r.logicalName]));
  let changed = 0;
  const from = new Set<string>();
  eachHost(cd.properties.definition, (host) => {
    const k = hostKey(host);
    if (!k || !nameOf.has(k) || same(nameOf.get(k)!)) return;
    changed++;
    from.add(nameOf.get(k) ?? "(no reference)");
  });
  // Point the kept key at the target, unless it already does (keeps the API shape of My flows as it is).
  if (!same(target.logicalName)) {
    const t = refs[targetKey];
    t.connection = { ...(t.connection ?? {}), connectionReferenceLogicalName: targetLogicalName };
  }

  const others = new Set(group.filter((r) => r.key !== targetKey).map((r) => r.key));
  let moved = 0;
  eachHost(cd.properties.definition, (host) => {
    const k = hostKey(host);
    if (!k || !others.has(k)) return;
    moved++;
    if (typeof host.connectionName === "string") host.connectionName = targetKey;
    else host.connection.name = String(host.connection.name).replace(`['${k}']`, `['${targetKey}']`);
  });
  for (const k of others) delete refs[k];

  return withRepair({ json: JSON.stringify(cd, null, 2), targetKey, moved, changed, from: [...from], removed: [...others] }, apiName);
}

/** Also points this connector's steps with missing keys at the kept key, and the others' where there's only one choice. */
function withRepair(r: Omit<RepointResult, "fixed" | "unresolved">, apiName: string): RepointResult {
  const rep = repairDangling(r.json, { [apiName]: r.targetKey });
  return { ...r, json: rep.json, fixed: rep.fixed, unresolved: rep.unresolved };
}

/**
 * Merges every step of a connector onto one key the flow already has (and the reference or
 * connection behind it), removing the other keys. Used where the target must be one the flow
 * already holds: My flows, saved through the Power Automate API.
 */
export function mergeOntoKey(json: string, apiName: string, targetKey: string): RepointResult {
  const group = readRefs(json).filter((r) => r.apiName === apiName);
  const target = group.find((r) => r.key === targetKey);
  if (!target) throw new Error(`This flow has no key ${targetKey} for ${apiName}.`);
  if (target.logicalName) return repoint(json, apiName, target.logicalName);

  const cd = JSON.parse(json) as Json;
  const refs = cd.properties.connectionReferences as Json;
  const label = (r: FlowRef) => r.logicalName ?? r.connectionName ?? r.key;
  const others = new Set(group.filter((r) => r.key !== targetKey).map((r) => r.key));
  const byKey = new Map(group.map((r) => [r.key, r]));
  const sameAsTarget = (r: FlowRef) => !!r.connectionName && r.connectionName === target.connectionName;
  let moved = 0;
  let changed = 0;
  const from = new Set<string>();
  eachHost(cd.properties.definition, (host) => {
    const k = hostKey(host);
    if (!k || !others.has(k)) return;
    moved++;
    const r = byKey.get(k)!;
    if (!sameAsTarget(r)) {
      changed++;
      from.add(label(r));
    }
    if (typeof host.connectionName === "string") host.connectionName = targetKey;
    else host.connection.name = String(host.connection.name).replace(`['${k}']`, `['${targetKey}']`);
  });
  for (const k of others) delete refs[k];
  return withRepair({ json: JSON.stringify(cd, null, 2), targetKey, moved, changed, from: [...from], removed: [...others] }, apiName);
}

/** A readable connector name for the common ones; otherwise the API name without "shared_". */
export function connectorLabel(apiName: string): string {
  const known: Record<string, string> = {
    shared_commondataserviceforapps: "Microsoft Dataverse",
    shared_sharepointonline: "SharePoint",
    shared_office365: "Office 365 Outlook",
    shared_office365users: "Office 365 Users",
    shared_teams: "Microsoft Teams",
    shared_approvals: "Approvals",
    shared_excelonlinebusiness: "Excel Online (Business)",
    shared_onedriveforbusiness: "OneDrive for Business",
    shared_sql: "SQL Server",
    shared_flowpush: "Notifications",
  };
  return known[apiName] ?? apiName.replace(/^shared_/, "");
}

/**
 * Merges several connectors at once, each onto the key chosen for it (apiName -> key), and
 * repairs steps with missing keys. One JSON out, so the whole flow is saved in one go.
 */
/** Several connectors in one pass, so there is no single target key. */
export type MergeAllResult = Omit<RepointResult, "targetKey"> & { connectors: number };

export function mergeAll(json: string, choices: Record<string, string>): MergeAllResult {
  let out = json;
  const total: Omit<RepointResult, "targetKey"> = { json, moved: 0, changed: 0, from: [], removed: [], fixed: 0, unresolved: [] };
  let connectors = 0;
  for (const [apiName, key] of Object.entries(choices)) {
    const r = mergeOntoKey(out, apiName, key);
    if (!r.moved && !r.removed.length && !r.fixed) continue;
    connectors++;
    out = r.json;
    total.moved += r.moved;
    total.changed += r.changed;
    total.fixed += r.fixed;
    total.from.push(...r.from);
    total.removed.push(...r.removed);
  }
  // Repair anything left (e.g. a connector whose only problem was a missing key), then report what still can't be placed.
  const rep = repairDangling(out, choices);
  return { ...total, json: rep.fixed ? rep.json : out, fixed: total.fixed + rep.fixed, unresolved: rep.unresolved, connectors };
}

/**
 * The merged JSON, but with every connection key the flow had before still listed. Saved first,
 * so a save Power Automate refuses but half keeps can't leave a step without its key.
 */
export function withKeysKept(merged: string, before: string): string {
  const m = JSON.parse(merged);
  const b = JSON.parse(before);
  const now = m.properties?.connectionReferences ?? {};
  const refs = { ...(b.properties?.connectionReferences ?? {}), ...now };
  if (Object.keys(refs).length === Object.keys(now).length) return merged;
  m.properties.connectionReferences = refs;
  return JSON.stringify(m, null, 2);
}

/**
 * Same steps and same connection behind each key. Ignores formatting, key order and the
 * descriptive fields Power Automate fills in itself (icon, display name, tier...), which can
 * differ between two reads of an unchanged flow.
 */
export function sameFlow(a: string, b: string): boolean {
  const pick = (j: string) => {
    const p = JSON.parse(j).properties ?? {};
    const refs: Json = {};
    for (const [k, r] of Object.entries((p.connectionReferences ?? {}) as Json)) {
      refs[k] = {
        connection: r?.connectionName ?? r?.connection?.name ?? null,
        reference: logicalNameOf(r),
        source: String(r?.source ?? r?.runtimeSource ?? "").toLowerCase(),
        api: apiNameOf(k, r).toLowerCase(),
      };
    }
    return canon({ refs, definition: p.definition ?? {} });
  };
  return pick(a) === pick(b);
}

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Json)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
