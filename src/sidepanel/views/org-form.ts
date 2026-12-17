// Asks once for an environment's Dataverse address when the page doesn't show it
// (Power Automate URLs carry only the environment ID).

import { setEnvironmentUrl } from "../../shared/environments";
import { button, h } from "../dom";

// ---------- no org URL yet ----------

export function orgForm(environmentId: string | undefined, saved: () => void): HTMLElement {
  const input = h("input", { type: "url", placeholder: "https://yourorg.crm.dynamics.com", "aria-label": "Dataverse URL" });
  const error = h("p", { class: "note error" });
  error.hidden = true;
  const save = async () => {
    if (!environmentId) return;
    try {
      await setEnvironmentUrl(environmentId, input.value.trim());
      saved();
    } catch (err) {
      error.textContent = (err as Error).message;
      error.hidden = false;
    }
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && void save());
  return h(
    "div",
    { class: "view" },
    h(
      "p",
      {},
      "Powerbench needs this environment's Dataverse address once. Find it in the admin center under the environment's Environment URL, or open this tool from a model-driven app page, where the address is read from the page.",
    ),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Dataverse URL"), input),
    error,
    h("div", { class: "actions" }, button("Save", () => void save(), "btn primary")),
  );
}
