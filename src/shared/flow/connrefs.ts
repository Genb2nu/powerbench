// Connection references in a flow's JSON: which ones it uses, how many steps use each,
// and rewriting the flow so all steps for one connector use a single reference.
// Pure functions over the clientdata JSON, so they are easy to test.

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type FlowRef = {
  /** Key inside properties.connectionReferences, e.g. "shared_commondataserviceforapps_1". */
  key: string;
  /** The Dataverse connection reference it points at, e.g. "cr_dataverse_svc". */
  logicalName: string | null;
  /** Connector, e.g. "shared_commondataserviceforapps". */
  apiName: string;
  /** Number of triggers and actions that use this key. */
  uses: number;
};

/** "shared_commondataserviceforapps_1" -> "shared_commondataserviceforapps" when api.name is absent. */
function apiNameOf(key: string, ref: Json): string {
  const fromApi = typeof ref?.api?.name === "string" ? ref.api.name : null;
  return fromApi ?? key.replace(/_\d+$/, "");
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
    logicalName: typeof ref?.connection?.connectionReferenceLogicalName === "string" ? ref.connection.connectionReferenceLogicalName : null,
    apiName: apiNameOf(key, ref),
    uses: uses.get(key) ?? 0,
  }));
}

/** One Dataverse connection reference as the flow uses it: possibly under several keys. */
export type UsedReference = { logicalName: string | null; keys: string[]; uses: number };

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
      const id = r.logicalName ? r.logicalName.toLowerCase() : `key:${r.key}`;
      const u = byName.get(id) ?? { logicalName: r.logicalName, keys: [], uses: 0 };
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
  const t = refs[targetKey];
  t.connection = { ...(t.connection ?? {}), connectionReferenceLogicalName: targetLogicalName };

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

  return { json: JSON.stringify(cd, null, 2), targetKey, moved, changed, from: [...from], removed: [...others] };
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
