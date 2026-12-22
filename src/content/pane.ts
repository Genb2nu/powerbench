// Adds a "JSON" button to the Power Automate designer's own toolbar. It opens the
// Flow editor in a wide pane on the right of the page (an extension frame), which
// can be resized by dragging its edge or switched to full width.
//
// The designer's markup isn't ours and changes, so the button is found by the
// undo/redo controls and put back whenever the designer re-renders. If those
// can't be found, the button floats at the top right instead.

import { parseFlowUrl } from "../shared/context";

const BTN_ID = "powerbench-json-button";
const PANE_ID = "powerbench-pane";
const WIDTH_KEY = "paneWidth";
const MIN_PX = 420;
const DEFAULT_FRACTION = 0.64;

const BRAND = "#0e6e78";
/** Power Automate blue, as the designer's toolbar icons and our Power Automate group use. */
const PA_BLUE = "#0f6cbd";
const CODE_ICON =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6l-6 6 6 6M16 6l6 6-6 6"/></svg>';

/**
 * In a frame (Power Apps shows the flow designer inside one), the page address that says which
 * flow this is belongs to the tab, not the frame; designer.ts asks the service worker for it.
 */
export const IN_FRAME = window.top !== window;
let tabUrl: string | undefined;
export function setTabUrl(url: string | undefined): void {
  tabUrl = url;
}

/** Designer pages: a flow URL that isn't its details, run history or analytics page. */
function designerFlow() {
  const href = IN_FRAME ? tabUrl : location.href;
  if (!href) return null;
  const ctx = parseFlowUrl(href);
  if (!ctx) return null;
  if (/\/(details|runs|analytics|owners|connections)(\/|$)/i.test(new URL(href).pathname)) return null;
  return ctx;
}

function findAnchor(): HTMLElement | null {
  const sel = [
    'button[aria-label*="Redo" i]',
    'button[title*="Redo" i]',
    'button[aria-label*="Undo" i]',
    'button[title*="Undo" i]',
    '[role="menuitem"][aria-label*="Redo" i]',
    '[role="menuitem"][aria-label*="Undo" i]',
  ];
  for (const s of sel) {
    const el = document.querySelector<HTMLElement>(s);
    if (el?.parentElement && el.offsetParent !== null) return el;
  }
  return commandBarEdit();
}

/**
 * A flow's details page (no designer toolbar): the "Edit" command in the page's command bar,
 * so JSON sits next to it. Power Apps shows details and designer under the same kind of URL,
 * so this is told apart by the page, not the address. The item's wrapper is returned, so the
 * button lands between commands rather than inside one.
 */
function commandBarEdit(): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')) {
    if (el.offsetParent === null || el.textContent?.trim() !== "Edit") continue;
    const bar = el.closest<HTMLElement>('[role="menubar"], [role="toolbar"], .ms-CommandBar, [class*="commandBar" i], [class*="CommandBar"]');
    if (!bar || el.getBoundingClientRect().top > 200) continue; // the page's command bar, not the Details card's Edit link
    let item: HTMLElement = el;
    while (item.parentElement && item.parentElement !== bar && item.parentElement.children.length === 1) item = item.parentElement;
    return item;
  }
  return null;
}

function makeButton(floating: boolean): HTMLButtonElement {
  const b = document.createElement("button");
  b.id = BTN_ID;
  b.type = "button";
  b.title = "Edit this flow's JSON in Powerbench";
  b.setAttribute("aria-label", "Open the flow JSON in Powerbench");
  // Looks like the designer's own toolbar buttons: no border, blue icon, dark label.
  b.innerHTML = `<span style="display:inline-flex;color:${PA_BLUE}">${CODE_ICON}</span><span class="pb-label">JSON</span>`;
  Object.assign(b.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: "6px",
    height: "32px",
    padding: "0 8px",
    margin: "0 2px",
    border: "1px solid transparent",
    borderRadius: "4px",
    background: "transparent",
    color: "#242424",
    font: '400 14px "Segoe UI", "Segoe UI Web (West European)", system-ui, sans-serif',
    cursor: "pointer",
    flexShrink: "0",
    alignSelf: "center",
    verticalAlign: "middle",
  } satisfies Partial<CSSStyleDeclaration>);
  b.addEventListener("pointerenter", () => (b.style.background = "#f5f5f5"));
  b.addEventListener("pointerleave", () => (b.style.background = floating ? "#ffffff" : "transparent"));
  if (floating) {
    Object.assign(b.style, { position: "fixed", top: "60px", right: "16px", zIndex: "2147483000", background: "#ffffff", border: "1px solid #d1d1d1", boxShadow: "0 2px 8px rgb(0 0 0 / 0.15)" });
  }
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    // In a frame the pane belongs to the whole tab, so the top page opens it (via the worker).
    // Fails only if the extension was reloaded since the page opened: drop the stale button.
    const toggle = IN_FRAME ? chrome.runtime.sendMessage({ type: "powerbench:toggle-pane" }) : togglePane();
    Promise.resolve(toggle).catch(() => b.remove());
  });
  return b;
}

let floatingSince = 0;

/** Puts the button in the toolbar (or floating) when on a flow designer; removes it elsewhere. */
export function ensureButton(): void {
  const existing = document.getElementById(BTN_ID);
  if (!designerFlow()) {
    existing?.remove();
    closePane();
    return;
  }
  const anchor = findAnchor();
  if (anchor) {
    // Already in the toolbar next to the anchor: nothing to do.
    if (existing && existing.parentElement === anchor.parentElement && existing.style.position !== "fixed") return;
    existing?.remove();
    const b = makeButton(false);
    anchor.insertAdjacentElement("afterend", b);
    matchToolbar(b, anchor);
    return;
  }
  if (existing || IN_FRAME) return;
  // Power Apps pages have their own layout around the flow; a floating button covers it. There,
  // the button shows only where it has a place (the designer toolbar, or the command bar).
  if (!/powerautomate\./i.test(location.hostname)) return;
  // Give the designer a moment to draw its toolbar before falling back to a floating button.
  if (!floatingSince) floatingSince = Date.now();
  if (Date.now() - floatingSince > 4000) document.body.append(makeButton(true));
}

/**
 * Sizes our toolbar button like the designer's own (height, font, padding, line height,
 * alignment), read from the button next to it, so the row lines up. Colours stay ours:
 * the neighbour is often a greyed-out Undo or Redo.
 */
export function matchToolbar(b: HTMLElement, like: HTMLElement): void {
  try {
    const cs = getComputedStyle(like);
    Object.assign(b.style, {
      height: cs.height,
      lineHeight: cs.lineHeight,
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      paddingTop: cs.paddingTop,
      paddingBottom: cs.paddingBottom,
      marginTop: cs.marginTop,
      marginBottom: cs.marginBottom,
      verticalAlign: cs.verticalAlign,
      alignSelf: cs.alignSelf === "auto" ? "center" : cs.alignSelf,
      boxSizing: cs.boxSizing,
    } satisfies Partial<CSSStyleDeclaration>);
  } catch {
    /* keep our own sizes */
  }
}

/**
 * When the toolbar has no room (a narrow window), our buttons drop their labels and keep
 * their icons, so the designer's own commands (Save, Flow checker, Test) stay in view.
 * Measured with labels shown each time, so they come back when the window widens.
 */
export function fitToolbar(): void {
  const ours = ["powerbench-json-button", "powerbench-fold-button"].map((id) => document.getElementById(id)).filter((x): x is HTMLElement => !!x && x.style.position !== "fixed");
  if (!ours.length) return;
  const bar = ours[0]!.parentElement;
  if (!bar) return;
  const labels = ours.flatMap((b) => [...b.querySelectorAll<HTMLElement>(".pb-label")]);
  labels.forEach((l) => (l.style.display = ""));
  const right = Math.min(bar.getBoundingClientRect().right, document.documentElement.clientWidth);
  const top = ours[0]!.getBoundingClientRect().top;
  const kids = [...bar.children].filter((k): k is HTMLElement => k instanceof HTMLElement && k.offsetParent !== null);
  const crowded = bar.scrollWidth > bar.clientWidth + 1 || kids.some((k) => {
    const r = k.getBoundingClientRect();
    return r.right > right + 1 || Math.abs(r.top - top) > r.height / 2; // cut off, or wrapped to a second row
  });
  if (crowded) labels.forEach((l) => (l.style.display = "none"));
}

// ---------- the pane ----------

async function savedWidth(): Promise<number> {
  const v = (await chrome.storage.local.get(WIDTH_KEY))[WIDTH_KEY];
  return typeof v === "number" && v > 0.2 && v <= 1 ? v : DEFAULT_FRACTION;
}

export function closePane(): void {
  document.getElementById(PANE_ID)?.remove();
  window.removeEventListener("message", onFrameMessage);
}

let paneControl: ((action: string) => void) | undefined;

/** Full width / Close buttons live in the editor frame's tab row and post here. */
function onFrameMessage(e: MessageEvent): void {
  const frame = document.querySelector<HTMLIFrameElement>(`#${PANE_ID} iframe`);
  if (!frame || e.source !== frame.contentWindow || e.origin !== new URL(chrome.runtime.getURL("")).origin) return;
  if (e.data?.type === "powerbench:pane" && typeof e.data.action === "string") paneControl?.(e.data.action);
}

export async function togglePane(): Promise<void> {
  if (document.getElementById(PANE_ID)) return closePane();
  await openPane();
}

/** Opens the pane (or switches its tab if open). False when this isn't a flow designer page. */
export async function openPane(tab?: string): Promise<boolean> {
  const ctx = designerFlow();
  if (!ctx) return false;
  const open = document.querySelector<HTMLIFrameElement>(`#${PANE_ID} iframe`);
  if (open) {
    if (tab) open.contentWindow?.postMessage({ type: "powerbench:show", tab }, new URL(chrome.runtime.getURL("")).origin);
    return true;
  }

  let fraction = await savedWidth();
  let full = false;

  const host = document.createElement("div");
  host.id = PANE_ID;
  Object.assign(host.style, {
    position: "fixed",
    top: "0",
    right: "0",
    bottom: "0",
    zIndex: "2147483001",
    display: "flex",
    background: "#ffffff",
    boxShadow: "-6px 0 24px rgb(0 0 0 / 0.18)",
  } satisfies Partial<CSSStyleDeclaration>);
  const grip = document.createElement("div");
  grip.title = "Drag to resize";
  Object.assign(grip.style, { width: "6px", cursor: "col-resize", background: "#e3e6ea", flexShrink: "0" } satisfies Partial<CSSStyleDeclaration>);
  grip.addEventListener("pointerenter", () => (grip.style.background = BRAND));
  grip.addEventListener("pointerleave", () => !grip.hasPointerCapture?.(0) && (grip.style.background = "#e3e6ea"));
  const frame = document.createElement("iframe");
  const q = new URLSearchParams({ flow: ctx.flowId, env: ctx.environmentId, mode: "pane" });
  if (ctx.solutionId) q.set("sol", ctx.solutionId);
  if (tab) q.set("tab", tab);
  frame.src = chrome.runtime.getURL(`editor/index.html?${q}`);
  frame.allow = "clipboard-read; clipboard-write";
  frame.title = "Powerbench flow editor";
  Object.assign(frame.style, { flex: "1", border: "0", minWidth: "0", height: "100%", display: "block" } satisfies Partial<CSSStyleDeclaration>);
  host.append(grip, frame);

  const apply = () => {
    host.style.width = full ? "100vw" : `${Math.max(MIN_PX, Math.round(window.innerWidth * fraction))}px`;
  };
  apply();
  window.addEventListener("resize", apply);
  paneControl = (action) => {
    if (action === "close") closePane();
    else if (action === "full" || action === "split") {
      full = action === "full";
      apply();
    }
  };
  window.addEventListener("message", onFrameMessage);

  // Drag the left edge to resize; remembered for next time.
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    full = false;
    frame.contentWindow?.postMessage({ type: "powerbench:full", full: false }, new URL(chrome.runtime.getURL("")).origin);
    grip.style.background = BRAND;
    grip.setPointerCapture(e.pointerId);
    frame.style.pointerEvents = "none";
    const move = (ev: PointerEvent) => {
      fraction = Math.min(1, Math.max(MIN_PX / window.innerWidth, (window.innerWidth - ev.clientX) / window.innerWidth));
      apply();
    };
    const up = () => {
      grip.style.background = "#e3e6ea";
      frame.style.pointerEvents = "";
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      void chrome.storage.local.set({ [WIDTH_KEY]: fraction });
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  });

  document.body.append(host);
  return true;
}
