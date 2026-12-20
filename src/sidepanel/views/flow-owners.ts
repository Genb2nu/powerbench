// Flow owners: every cloud flow in the environment and who owns it, so you can see at a
// glance which flows belong to someone who has left, or to a team rather than a person.

import { byOwner, listFlowsWithOwners, SignInNeeded, type FlowSummary } from "../../shared/dataverse/client";
import { STATE_LABEL } from "../../shared/flow/load";
import { button, h } from "../dom";
import type { Situation, ToolActions } from "../tools";
import { orgForm } from "./org-form";

type State = {
  orgUrl: string;
  environmentId: string;
  flows: FlowSummary[] | "loading" | Error;
  filter: string;
  grouped: boolean;
};

let state: State | null = null;
let root: HTMLElement | null = null;

export type FlowOwnersHost = { situation: Situation; actions: ToolActions; orgSaved(): void };

export function mountFlowOwners(body: HTMLElement, host: FlowOwnersHost): void {
  const { orgUrl, environmentId } = host.situation;
  if (!orgUrl) {
    root = null;
    body.replaceChildren(orgForm(environmentId, host.orgSaved));
    return;
  }
  if (state?.orgUrl === orgUrl && root && body.contains(root)) return;
  if (state?.orgUrl !== orgUrl) state = { orgUrl, environmentId: environmentId ?? "", flows: "loading", filter: "", grouped: true };
  root = h("div", { class: "view" });
  body.replaceChildren(root);
  draw(host);
  if (state.flows === "loading") void load(host);
}

async function load(host: FlowOwnersHost): Promise<void> {
  const s = state!;
  try {
    s.flows = await listFlowsWithOwners(s.orgUrl);
  } catch (err) {
    s.flows = err as Error;
  }
  if (state === s) draw(host);
}

const matches = (f: FlowSummary, q: string) =>
  !q || f.name.toLowerCase().includes(q) || f.owner.toLowerCase().includes(q);

function draw(host: FlowOwnersHost): void {
  if (!root || !state) return;
  const s = state;
  const scroll = root.parentElement?.scrollTop ?? 0;
  const hadFocus = document.activeElement === root.querySelector("#fo-filter");

  root.replaceChildren(
    h("div", { class: "org-line" }, h("span", {}, "Dataverse "), h("strong", {}, new URL(s.orgUrl).hostname)),
  );

  if (s.flows === "loading") return void root.append(h("p", { class: "muted" }, "Reading the environment's flows…"));
  if (s.flows instanceof Error)
    return void root.append(h("p", { class: s.flows instanceof SignInNeeded ? "note warn" : "note error" }, s.flows.message));

  const all = s.flows;
  const q = s.filter.trim().toLowerCase();
  const shown = all.filter((f) => matches(f, q));

  const filter = h("input", { type: "search", id: "fo-filter", placeholder: "Filter by flow or owner", "aria-label": "Filter by flow or owner", value: s.filter });
  filter.addEventListener("input", () => {
    s.filter = (filter as HTMLInputElement).value;
    draw(host);
  });

  const owners = new Set(all.map((f) => f.owner || "(no owner)"));
  const toggle = button(s.grouped ? "Show as one list" : "Group by owner", () => {
    s.grouped = !s.grouped;
    draw(host);
  });

  root.append(
    h("p", { class: "muted" }, `${all.length} flow${all.length === 1 ? "" : "s"} · ${owners.size} owner${owners.size === 1 ? "" : "s"}${q ? ` · ${shown.length} shown` : ""}`),
    h("div", { class: "actions" }, filter, toggle),
  );

  if (!shown.length) return void root.append(h("p", { class: "note" }, "No flow matches that."));

  if (s.grouped)
    for (const g of byOwner(shown))
      root.append(
        h(
          "section",
          { class: "card cr-card" },
          h(
            "div",
            { class: "group-head" },
            h("h2", { class: "group-title" }, g.owner),
            h("span", { class: "muted" }, `${g.ownerType === "team" ? "team · " : ""}${g.flows.length} flow${g.flows.length === 1 ? "" : "s"}`),
          ),
          ...g.flows.map((f) => row(f, host, false)),
        ),
      );
  else root.append(h("section", { class: "card cr-card" }, ...shown.map((f) => row(f, host, true))));

  if (root.parentElement) root.parentElement.scrollTop = scroll;
  if (hadFocus) {
    const el = root.querySelector<HTMLInputElement>("#fo-filter");
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }
}

function row(f: FlowSummary, host: FlowOwnersHost, withOwner: boolean): HTMLElement {
  const s = state!;
  // Power Automate URLs use the unique id, which is not always the row id.
  const url = `https://make.powerautomate.com/environments/${encodeURIComponent(s.environmentId)}/flows/${f.urlId}/details`;
  const open = button("Open", () => host.actions.openTab(url), "btn");
  open.title = "Open this flow in Power Automate";
  const state_ = STATE_LABEL[f.state] ?? String(f.state);
  return h(
    "div",
    { class: "cr-ref" },
    h(
      "div",
      {},
      h("strong", {}, f.name),
      h(
        "div",
        { class: "muted" },
        `${withOwner ? `${f.owner || "(no owner)"} · ` : ""}${state_}${f.modifiedOn ? ` · changed ${f.modifiedOn.slice(0, 10)}` : ""}`,
      ),
    ),
    h("div", { class: "actions" }, s.environmentId ? open : h("span", { class: "muted" }, "")),
  );
}
