// Is Powerbench signed in? Three separate sign-ins, checked without opening any tab:
// - Power Automate: the portal's own sign-in, borrowed by an open Power Automate tab (My flows, environment list).
// - Dataverse: the browser's sign-in to this environment's own address (solution flows, API viewer, copying).
// - SharePoint: the browser's sign-in to the SharePoint address (SharePoint IDs).

import { dvGet, SignInNeeded } from "./dataverse/client";
import { signInOnce } from "./dataverse/signin";
import { isPowerAutomateHost } from "./page";
import { hasSharePointAccess, knownTenant, spSignedIn } from "./sharepoint";

export type ServiceId = "flow" | "dataverse" | "sharepoint";
export type ServiceState = {
  id: ServiceId;
  label: string;
  /** on: signed in; off: not signed in (can sign in); na: nothing to check here. */
  state: "on" | "off" | "na";
  detail: string;
  /** Where Sign in opens, when that can help. */
  signInUrl?: string;
};

async function flowState(): Promise<ServiceState> {
  const base = { id: "flow" as const, label: "Power Automate" };
  const tabs = (await chrome.tabs.query({})).filter((t) => {
    try {
      return t.id !== undefined && !!t.url && isPowerAutomateHost(new URL(t.url).hostname);
    } catch {
      return false;
    }
  });
  if (!tabs.length) return { ...base, state: "na", detail: "No Power Automate tab open. My flows and the environment list need one." };
  for (const tab of tabs) {
    const r = (await chrome.tabs.sendMessage(tab.id!, { type: "powerbench:list-environments" }).catch(() => ({ ok: false, reason: "not-ready" }))) as { ok: boolean; reason?: string };
    if (r.ok) return { ...base, state: "on", detail: "Signed in, through the Power Automate tab." };
    if (r.reason === "not-ready") continue;
    return { ...base, state: "off", detail: r.reason === "not-signed-in-yet" ? "Power Automate is still signing in on its tab." : `Power Automate didn't answer (${r.reason}). Reload its tab.` };
  }
  return { ...base, state: "off", detail: "Reload the Power Automate tab once (it was open before Powerbench was loaded)." };
}

async function dataverseState(orgUrl?: string): Promise<ServiceState> {
  const base = { id: "dataverse" as const, label: "Dataverse" };
  if (!orgUrl) return { ...base, state: "na", detail: "No Dataverse address known for this page." };
  const host = new URL(orgUrl).hostname;
  try {
    await dvGet(orgUrl, "WhoAmI");
    return { ...base, state: "on", detail: `Signed in to ${host}.` };
  } catch (err) {
    if (err instanceof SignInNeeded) return { ...base, state: "off", detail: `Not signed in to ${host} yet.`, signInUrl: `${new URL(orgUrl).origin}/api/data/v9.2/WhoAmI` };
    return { ...base, state: "off", detail: `${host}: ${(err as Error).message}` };
  }
}

async function sharePointState(): Promise<ServiceState> {
  const base = { id: "sharepoint" as const, label: "SharePoint" };
  const tenant = await knownTenant();
  if (!tenant) return { ...base, state: "na", detail: "Not used yet (SharePoint IDs asks for your SharePoint address)." };
  const host = new URL(tenant).hostname;
  if (!(await hasSharePointAccess())) return { ...base, state: "na", detail: `Not allowed yet: SharePoint IDs asks once.` };
  return (await spSignedIn(tenant))
    ? { ...base, state: "on", detail: `Signed in to ${host}.` }
    : { ...base, state: "off", detail: `Not signed in to ${host} yet.`, signInUrl: `${tenant}/_api/web?$select=Title` };
}

export async function checkSignIns(orgUrl?: string): Promise<ServiceState[]> {
  return Promise.all([flowState(), dataverseState(orgUrl), sharePointState()]);
}

/** Signs in to one service in a background tab (comes to the front if Microsoft asks for something). */
export function signInService(s: ServiceState): Promise<boolean> {
  return s.signInUrl ? signInOnce(s.signInUrl, true) : Promise.resolve(false);
}
