// Checks an Excel Online (Business) step the way Power Automate does when it saves a flow
// (it looks up the step's file and table), but with what Powerbench can see: the file and
// table through the user's own SharePoint sign-in, and the step's connection through the
// Power Automate tab. Turns a bare "GetTable: NotFound" into which of those is missing.

import { readTables, SharePointError, SharePointSignIn, spGet } from "../sharepoint";
import { API_VERSION, flowApi, FlowApiError } from "./flowapi";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type ExcelStep = {
  name: string;
  host: string;
  siteId: string;
  webId: string;
  drive: string;
  file: string;
  table?: string;
  /** The path the designer noted for the file, if any (the step's metadata). */
  path?: string;
  connectionKey?: string;
};

/** Excel steps whose file lives in SharePoint or OneDrive (source "sites/{host},{site},{web}" or "me"). */
export function excelSteps(json: string): ExcelStep[] {
  const cd = JSON.parse(json) as Json;
  const out: ExcelStep[] = [];
  const walk = (steps: unknown) => {
    if (!steps || typeof steps !== "object") return;
    for (const [name, step] of Object.entries(steps as Json)) {
      const host = step?.inputs?.host;
      const p = step?.inputs?.parameters ?? {};
      if (/excelonlinebusiness/i.test(String(host?.apiId ?? host?.connectionName ?? "")) && p.drive && p.file) {
        const m = /^sites\/([^,]+),([0-9a-f-]{36}),([0-9a-f-]{36})$/i.exec(String(p.source ?? ""));
        if (m) {
          const path = typeof step?.metadata?.[p.file] === "string" ? step.metadata[p.file] : undefined;
          out.push({ name, host: m[1]!, siteId: m[2]!, webId: m[3]!, drive: String(p.drive), file: String(p.file), table: p.table ? String(p.table) : undefined, path, connectionKey: host?.connectionName });
        }
      }
      walk(step?.actions);
      walk(step?.else?.actions);
      for (const c of Object.values((step?.cases ?? {}) as Json)) walk((c as Json)?.actions);
      walk(step?.default?.actions);
    }
  };
  walk(cd.properties?.definition?.actions);
  return out;
}

export type Check = { ok: boolean | null; text: string };
export type ExcelReport = { step: string; file: Check; table: Check; connection: Check; verdict: string };

export async function checkExcelStep(step: ExcelStep, json: string, environmentId: string | undefined): Promise<ExcelReport> {
  const origin = `https://${step.host}`;
  const file: Check = { ok: null, text: "" };
  const table: Check = { ok: null, text: "Not checked (the file wasn't found)." };
  let siteUrl = origin;
  try {
    const site = await spGet<{ webUrl?: string }>(`${origin}/_api/v2.0/sites/${step.host},${step.siteId},${step.webId}?$select=webUrl`);
    if (site.webUrl) siteUrl = site.webUrl;
  } catch {
    /* fall back to the tenant root */
  }
  try {
    const item = await spGet<{ name: string; webUrl?: string; parentReference?: { path?: string } }>(
      `${siteUrl}/_api/v2.0/drives/${step.drive}/items/${step.file}?$select=name,webUrl,parentReference`,
    );
    const where = item.parentReference?.path?.replace(/^.*root:/, "") || "/";
    file.ok = true;
    file.text = `Found with your account: ${item.name} in ${where}.`;
  } catch (err) {
    file.ok = err instanceof SharePointError && err.status === 404 ? false : null;
    file.text =
      file.ok === false
        ? `Not found with your account either${step.path ? ` (the step expects ${step.path})` : ""}: it was moved, renamed or deleted, or its library changed.`
        : err instanceof SharePointSignIn
          ? `Couldn't check: ${err.message}`
          : `Couldn't check: ${(err as Error).message}`;
  }
  if (file.ok) {
    try {
      const { tables, idsKnown } = await readTables(siteUrl, step.drive, step.file);
      if (!idsKnown) table.text = "SharePoint didn't list the workbook's tables, so the table couldn't be checked.";
      else {
        const want = (step.table ?? "").toLowerCase();
        const hit = tables.find((t) => t.id?.toLowerCase() === want || t.name.toLowerCase() === want);
        table.ok = !!hit;
        table.text = hit ? `Table found: ${hit.name}.` : `No table ${step.table} in the file. Tables there now: ${tables.map((t) => t.name).join(", ") || "none"}.`;
      }
    } catch (err) {
      table.text = `Couldn't check: ${(err as Error).message}`;
    }
  }
  const connection = await checkConnection(step, json, environmentId);
  return { step: step.name.replace(/_/g, " "), file, table, connection, verdict: verdict(file, table, connection) };
}

async function checkConnection(step: ExcelStep, json: string, environmentId: string | undefined): Promise<Check> {
  const ref = (JSON.parse(json).properties?.connectionReferences ?? {})[step.connectionKey ?? ""] as Json | undefined;
  const name = ref?.connectionName;
  if (!ref || typeof name !== "string") return { ok: null, text: "The step's connection isn't named in the flow, so it couldn't be checked." };
  const source = String(ref.source ?? "");
  const runOnly = /invoker/i.test(source) ? " It is set to \"provided by run-only user\" (Invoker)." : "";
  if (!environmentId) return { ok: null, text: `Connection ${name}.${runOnly}` };
  try {
    const path = `/providers/Microsoft.PowerApps/apis/shared_excelonlinebusiness/connections/${name}?api-version=${API_VERSION}&$filter=environment%20eq%20'${environmentId}'`;
    const c = await flowApi<Json>(environmentId, "GET", path);
    const p = c?.properties ?? {};
    const account = p.authenticatedUser?.name ?? p.displayName ?? p.createdBy?.userPrincipalName ?? "an unknown account";
    const status = (p.statuses ?? []).map((s: Json) => s.status).join(", ") || "unknown";
    const ok = /connected/i.test(status);
    return { ok, text: `Signs in as ${account}; status ${status}.${runOnly}` };
  } catch (err) {
    if (err instanceof FlowApiError && err.status === 404) return { ok: false, text: `The step's connection ${name} doesn't exist in this environment any more.${runOnly}` };
    return { ok: null, text: `Couldn't read the step's connection ${name}: ${(err as Error).message}${runOnly}` };
  }
}

function verdict(file: Check, table: Check, connection: Check): string {
  if (file.ok === false) return "The file is gone from where the step points. Pick it again (SharePoint IDs gives the current values), then save.";
  if (table.ok === false) return "The file is there but the table isn't. Pick the table again, then save.";
  if (connection.ok === false) return "The file and table are there, but the step's connection isn't working. Fix it under Data → Connections, then save.";
  if (file.ok && (table.ok || table.ok === null) && connection.ok)
    return "The file is there for you. Power Automate checks it with the step's connection, so if that account is not yours, it may not be able to see the file.";
  return "Couldn't check everything; see each line.";
}
