import { flowIdInPath, isMakerHost } from "./page";
// What the extension knows about the page the user is on.

export type FlowContext = {
  /** Power Platform environment ID, from the maker portal URL (Power Automate or Power Apps). */
  environmentId: string;
  /** Flow ID from the URL. For solution flows this is the Dataverse workflowid. */
  flowId: string;
  /** Solution ID when the URL is inside a solution, which means a solution flow. */
  solutionId?: string;
  url: string;
};

const GUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const ENV_RE = /\/environments\/([^/?#]+)/;
const SOLUTION_RE = new RegExp(`/solutions/(${GUID})`);

/** Reads environment, flow and solution IDs from a Power Automate URL. */
export function parseFlowUrl(url: string): FlowContext | null {
  const u = new URL(url);
  if (!isMakerHost(u.hostname)) return null;
  const env = ENV_RE.exec(u.pathname)?.[1];
  const flow = flowIdInPath(u.pathname);
  if (!env || !flow) return null;
  const solution = SOLUTION_RE.exec(u.pathname)?.[1];
  return { environmentId: env, flowId: flow.toLowerCase(), solutionId: solution?.toLowerCase(), url };
}
