// Turning Power Automate's save errors into something a maker can act on.

import { connectorLabel, readRefs } from "./connrefs";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export type SaveErrorExplained = { summary: string; steps: string[]; todo?: string };

/** Names of the triggers and actions that use a connector (e.g. "excelonlinebusiness"), nested ones included. */
export function stepsUsing(json: string, api: string): string[] {
  const want = api.toLowerCase().replace(/^shared_/, "");
  let cd: Json;
  try {
    cd = JSON.parse(json);
  } catch {
    return [];
  }
  const keyApi = new Map(readRefs(json).map((r) => [r.key, r.apiName.toLowerCase().replace(/^shared_/, "")]));
  const out: string[] = [];
  const walk = (steps: unknown) => {
    if (!steps || typeof steps !== "object") return;
    for (const [name, step] of Object.entries(steps as Json)) {
      const host = step?.inputs?.host;
      const fromId = typeof host?.apiId === "string" ? /\/apis\/(?:shared_)?([^/]+)$/i.exec(host.apiId)?.[1]?.toLowerCase() : undefined;
      const fromKey = typeof host?.connectionName === "string" ? keyApi.get(host.connectionName) : undefined;
      if ((fromId ?? fromKey) === want) out.push(name.replace(/_/g, " "));
      walk(step?.actions);
      walk(step?.else?.actions);
      for (const c of Object.values((step?.cases ?? {}) as Json)) walk((c as Json)?.actions);
      walk(step?.default?.actions);
    }
  };
  walk(cd.properties?.definition?.triggers);
  walk(cd.properties?.definition?.actions);
  return out;
}

export function explainSaveError(err: Error, json: string): SaveErrorExplained {
  const msg = err.message.replace(/\\+"/g, '"');
  const dyn = /dynamic operation request to API '([^']+)' operation '([^']+)' failed with status code '([^']+)'/i.exec(msg);
  if (dyn) {
    const [, api, op, status] = dyn;
    const name = connectorLabel(`shared_${api}`);
    const steps = stepsUsing(json, api!);
    const missing = /notfound|itemNotFound|404/i.test(`${status} ${msg}`);
    return {
      summary: missing
        ? `Power Automate re-checks each ${name} step when a flow is saved, and its check couldn't find the file or table that step points to (${op}: not found), so it refused the whole save.`
        : `Power Automate re-checks each ${name} step when a flow is saved, and that check failed (${op}: ${status}).`,
      steps,
      todo: missing
        ? `The file or table may have been moved, renamed or deleted, or the step's connection can't see it.${api === "excelonlinebusiness" ? " Check the Excel step below says which." : ""}`
        : "Open the step in the designer, check its inputs, save, then try again.",
    };
  }
  if (/InvalidOpenApiFlow/i.test(msg)) {
    return { summary: "Power Automate says the flow isn't valid as saved, so it refused it.", steps: [], todo: "Open the flow in the designer to see which step it marks, fix it, then try again." };
  }
  return { summary: err.message.length > 300 ? `${err.message.slice(0, 300)}…` : err.message, steps: [] };
}
