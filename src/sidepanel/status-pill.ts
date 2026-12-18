// The sign-in indicator in the header: one pill, and a small panel with each service.

import { checkSignIns, signInService, type ServiceState } from "../shared/status";
import { button, h } from "./dom";

/** A pill that checks the sign-ins now and again on click; `org` gives the Dataverse address to check. */
export function statusPill(org: () => string | undefined): HTMLElement {
  const wrap = h("div", { class: "pb-status" });
  const pill = h("button", { type: "button", class: "pb-status-pill", "aria-haspopup": "true", "aria-expanded": "false" }, "Checking…");
  const panel = h("div", { class: "pb-status-panel", role: "dialog", "aria-label": "Sign-in status" });
  panel.hidden = true;
  wrap.append(pill, panel);
  let states: ServiceState[] = [];
  let checking = false;

  const draw = () => {
    const relevant = states.filter((s) => s.state !== "na");
    const off = relevant.filter((s) => s.state === "off");
    pill.className = `pb-status-pill ${checking ? "is-checking" : off.length ? "is-off" : relevant.length ? "is-on" : "is-na"}`;
    pill.textContent = checking ? "Checking…" : off.length ? `${off.length} not signed in` : relevant.length ? "Signed in" : "Not connected";
    pill.title = states.map((s) => `${s.label}: ${s.state === "on" ? "signed in" : s.state === "off" ? "not signed in" : "n/a"}`).join("\n");
    panel.replaceChildren(
      ...states.map((s) =>
        h(
          "div",
          { class: `pb-status-row is-${s.state}` },
          h("span", { class: "pb-dot", "aria-hidden": "true" }),
          h("div", { class: "pb-status-text" }, h("strong", {}, s.label), h("span", { class: "muted" }, s.detail)),
          s.state === "off" && s.signInUrl
            ? button("Sign in", async () => {
                checking = true;
                draw();
                await signInService(s);
                await run();
              })
            : null,
        ),
      ),
      h("div", { class: "pb-status-foot" }, button("Check again", () => void run(), "btn")),
    );
  };
  const run = async () => {
    checking = true;
    draw();
    try {
      states = await checkSignIns(org());
    } catch {
      /* keep the last states */
    }
    checking = false;
    draw();
  };
  pill.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    pill.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden && !checking) void run();
  });
  document.addEventListener("click", (e) => {
    if (!wrap.contains(e.target as Node)) {
      panel.hidden = true;
      pill.setAttribute("aria-expanded", "false");
    }
  });
  // After the page has been read (the Dataverse address comes from it).
  setTimeout(() => void run(), 800);
  return wrap;
}
