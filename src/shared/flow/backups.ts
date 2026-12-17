// Keeps the last few versions of a flow, taken just before each save from Powerbench,
// so a bad save can be undone. Stored on this computer only (chrome.storage.local).

const MAX = 10;
const key = (orgUrl: string, workflowId: string) => `flowBackups:${orgUrl}|${workflowId}`;

export type Backup = { savedAt: string; name: string; json: string };

export async function listBackups(orgUrl: string, workflowId: string): Promise<Backup[]> {
  const k = key(orgUrl, workflowId);
  return ((await chrome.storage.local.get(k))[k] as Backup[] | undefined) ?? [];
}

export async function addBackup(orgUrl: string, workflowId: string, backup: Backup): Promise<void> {
  const k = key(orgUrl, workflowId);
  const list = [backup, ...(await listBackups(orgUrl, workflowId))].slice(0, MAX);
  await chrome.storage.local.set({ [k]: list });
}
