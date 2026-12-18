// SharePoint and Excel identifiers as the Power Automate connectors expect them, read
// from SharePoint itself with the user's browser sign-in (no app registration).
//
// What the Excel Online (Business) connector stores for a file in SharePoint:
//   source  "sites/{host},{siteId},{webId}"     the Graph site ID
//   drive   "b!" + base64url(siteId, webId, libraryId as GUID bytes)   the Graph drive ID
//   file    the drive item ID ("01…"), as SharePoint's v2.0 (Graph-compatible) API returns it
//   table   the workbook table ID ("{…}"), or its name, which the connector also accepts
// What the SharePoint connector stores: dataset = site address, table = list or library GUID.

export class SharePointSignIn extends Error {
  constructor(host: string) {
    super(`Open ${host} in a tab and sign in, then try again.`);
  }
}

export class SharePointError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

// ---------- pure helpers (tested) ----------

/** A GUID's 16 bytes in Microsoft's mixed-endian order. */
export function guidBytes(guid: string): Uint8Array {
  const hex = guid.replace(/[{}-]/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`Not a GUID: ${guid}`);
  const b = Uint8Array.from(hex.match(/../g)!.map((x) => parseInt(x, 16)));
  const swap = (i: number, n: number) => b.subarray(i, i + n).reverse();
  swap(0, 4);
  swap(4, 2);
  swap(6, 2);
  return b;
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The Graph drive ID of a document library: "b!" + its site, web and list IDs. */
export function driveId(siteId: string, webId: string, listId: string): string {
  const all = new Uint8Array(48);
  all.set(guidBytes(siteId), 0);
  all.set(guidBytes(webId), 16);
  all.set(guidBytes(listId), 32);
  return `b!${base64url(all)}`;
}

/** The Graph site ID with the "sites/" prefix the Excel connector uses as "source". */
export const excelSource = (host: string, siteId: string, webId: string) => `sites/${host.toLowerCase()},${siteId.toLowerCase()},${webId.toLowerCase()}`;

/** https://contoso.sharepoint.com/sites/Finance/Shared%20Documents/x.xlsx -> the site address, best guess. */
export function siteFromUrl(input: string): string {
  const u = new URL(input.trim());
  if (!/\.sharepoint\.com$/i.test(u.hostname)) throw new Error("Paste an address on *.sharepoint.com.");
  // Office links: /:x:/r/sites/Finance/... (full path), /:x:/s/Finance/... and /:x:/t/Team/... (short forms).
  let path = u.pathname;
  const link = /^\/:[a-z]+:\/([a-z])\/(.*)$/i.exec(path);
  if (link) path = `${{ s: "/sites/", t: "/teams/" }[(link[1] ?? "").toLowerCase()] ?? "/"}${link[2]}`;
  const m = /^\/(sites|teams|personal)\/[^/]+/i.exec(path);
  return `${u.origin}${m ? m[0] : ""}`;
}

// ---------- calls ----------

type Raw = { ok: boolean; status: number; text: string; redirected: boolean };

async function spTab(origin: string): Promise<number | undefined> {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  return tabs.find((t) => t.status === "complete")?.id ?? tabs[0]?.id;
}

const HEADERS = { Accept: "application/json;odata=nometadata" };

/** GET a SharePoint URL: inside an open SharePoint tab when there is one, else straight with cookies. */
export async function spGet<T>(url: string): Promise<T> {
  const u = new URL(url);
  if (!/\.sharepoint\.com$/i.test(u.hostname) || u.protocol !== "https:") throw new Error("Only SharePoint addresses are read.");
  const tabId = await spTab(u.origin);
  let raw: Raw;
  if (tabId !== undefined) {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      args: [url, HEADERS],
      func: async (x: string, headers: Record<string, string>) => {
        const r = await fetch(x, { credentials: "include", headers });
        return { ok: r.ok, status: r.status, text: await r.text(), redirected: r.redirected };
      },
    });
    raw = res?.result as Raw;
  } else {
    const r = await fetch(url, { credentials: "include", headers: HEADERS, redirect: "manual" });
    raw = { ok: r.ok, status: r.status, text: r.type === "opaqueredirect" ? "" : await r.text(), redirected: r.type === "opaqueredirect" };
  }
  if (!raw || raw.redirected || raw.status === 0 || raw.status === 401 || raw.status === 403) throw new SharePointSignIn(u.hostname);
  if (!raw.ok) {
    let msg = "";
    try {
      const j = JSON.parse(raw.text);
      msg = j?.error?.message?.value ?? j?.error?.message ?? j?.["odata.error"]?.message?.value ?? "";
    } catch {
      /* not JSON */
    }
    throw new SharePointError(`SharePoint answered ${raw.status}${msg ? `: ${msg}` : ""}`, raw.status);
  }
  try {
    return JSON.parse(raw.text) as T;
  } catch {
    throw new SharePointSignIn(u.hostname);
  }
}

export type Site = { url: string; host: string; title: string; siteId: string; webId: string };

export async function readSite(siteUrl: string): Promise<Site> {
  const [site, web] = await Promise.all([
    spGet<{ Id: string }>(`${siteUrl}/_api/site?$select=Id`),
    spGet<{ Id: string; Title: string; Url: string }>(`${siteUrl}/_api/web?$select=Id,Title,Url`),
  ]);
  return { url: web.Url ?? siteUrl, host: new URL(siteUrl).hostname, title: web.Title, siteId: site.Id, webId: web.Id };
}

export type SpList = { id: string; title: string; library: boolean; itemCount: number };

export async function readLists(siteUrl: string): Promise<SpList[]> {
  const r = await spGet<{ value: { Id: string; Title: string; BaseTemplate: number; BaseType: number; ItemCount: number }[] }>(
    `${siteUrl}/_api/web/lists?$select=Id,Title,BaseTemplate,BaseType,ItemCount,Hidden&$filter=Hidden eq false`,
  );
  return r.value
    .map((l) => ({ id: l.Id, title: l.Title, library: l.BaseType === 1, itemCount: l.ItemCount }))
    .sort((a, b) => Number(b.library) - Number(a.library) || a.title.localeCompare(b.title));
}

export type DriveItem = { id: string; name: string; folder: boolean; webUrl?: string };

/** Children of a folder (or the library root), from SharePoint's Graph-compatible v2.0 API. */
export async function readChildren(siteUrl: string, drive: string, itemId?: string): Promise<DriveItem[]> {
  const where = itemId ? `items/${itemId}` : "root";
  const r = await spGet<{ value: { id: string; name: string; folder?: unknown; webUrl?: string }[] }>(
    `${siteUrl}/_api/v2.0/drives/${drive}/${where}/children?$select=id,name,folder,webUrl&$top=500`,
  );
  return r.value
    .map((x) => ({ id: x.id, name: x.name, folder: !!x.folder, webUrl: x.webUrl }))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

export type ExcelTable = { id?: string; name: string };

/** Tables in a workbook: IDs from the workbook API when SharePoint serves it, else names only. */
export async function readTables(siteUrl: string, drive: string, itemId: string): Promise<{ tables: ExcelTable[]; idsKnown: boolean }> {
  try {
    const r = await spGet<{ value: { id: string; name: string }[] }>(`${siteUrl}/_api/v2.0/drives/${drive}/items/${itemId}/workbook/tables?$select=id,name`);
    return { tables: r.value.map((t) => ({ id: t.id, name: t.name })), idsKnown: true };
  } catch (err) {
    if (err instanceof SharePointSignIn) throw err;
  }
  return { tables: [], idsKnown: false };
}

/** The connector parameters block, in the shape used in flows. */
export function excelParameters(site: Site, listId: string, fileId: string, table?: ExcelTable): Record<string, string> {
  const out: Record<string, string> = {
    source: excelSource(site.host, site.siteId, site.webId),
    drive: driveId(site.siteId, site.webId, listId),
    file: fileId,
  };
  if (table) out.table = table.id ?? table.name;
  return out;
}

export function listParameters(site: Site, listId: string, itemId?: number): Record<string, string> {
  const out: Record<string, string> = { dataset: site.url, table: listId.toLowerCase() };
  if (itemId !== undefined) out.id = String(itemId);
  return out;
}

export type ListItem = { id: number; title: string };

/** The newest items of a list, with their titles when the list has one. */
export async function readItems(siteUrl: string, listId: string): Promise<ListItem[]> {
  const r = await spGet<{ value: { Id: number; Title?: string | null }[] }>(
    `${siteUrl}/_api/web/lists(guid'${listId}')/items?$select=Id,Title&$orderby=Id desc&$top=200`,
  );
  return r.value.map((i) => ({ id: i.Id, title: i.Title ?? "" }));
}

// ---------- permission ----------

export const SP_ORIGINS = ["https://*.sharepoint.com/*"];

export async function hasSharePointAccess(): Promise<boolean> {
  return chrome.permissions.contains({ origins: SP_ORIGINS });
}

/** Must run from a click: Chrome shows its own prompt. */
export async function askSharePointAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: SP_ORIGINS });
  } catch (err) {
    // E.g. "Only permissions specified in the manifest may be requested": an older copy of the
    // extension is still loaded. Said plainly instead of an uncaught error.
    throw new Error(`Chrome wouldn't ask for SharePoint access (${(err as Error).message}). Reload Powerbench on chrome://extensions, reload this page, then try again.`);
  }
}

// ---------- remembered sites ----------

const RECENT = "spRecentSites";

export async function recentSites(): Promise<string[]> {
  return ((await chrome.storage.local.get(RECENT))[RECENT] as string[] | undefined) ?? [];
}

export async function rememberSite(url: string): Promise<void> {
  const list = [url, ...(await recentSites()).filter((u) => u !== url)].slice(0, 10);
  await chrome.storage.local.set({ [RECENT]: list });
}

/** Sites the user can reach on a tenant, from SharePoint search. */
export async function searchSites(origin: string, text: string): Promise<{ url: string; title: string }[]> {
  const q = encodeURIComponent(`contentclass:STS_Site ${text}`.trim()).replace(/'/g, "''");
  const r = await spGet<{ PrimaryQueryResult?: { RelevantResults?: { Table?: { Rows?: { Cells: { Key: string; Value: string }[] }[] } } } }>(
    `${origin}/_api/search/query?querytext='${q}'&selectproperties='Title,Path'&rowlimit=30&trimduplicates=false`,
  );
  const rows = r.PrimaryQueryResult?.RelevantResults?.Table?.Rows ?? [];
  return rows
    .map((row) => Object.fromEntries(row.Cells.map((c) => [c.Key, c.Value])))
    .filter((c) => c.Path)
    .map((c) => ({ url: c.Path!, title: c.Title || c.Path! }));
}
