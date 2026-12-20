# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```sh
npm install
npm run build      # esbuild -> dist/ (the folder you load unpacked)
npm run watch      # rebuild on change, sourcemaps on, no minify
npm run typecheck  # tsc --noEmit (strict, noUncheckedIndexedAccess)
npm test           # bundles test/*.test.ts to .test-dist/ and runs node --test
npm run zip        # build + powerbench.zip for the stores
```

Single test file: run `npm test` once, then `node --test .test-dist/<name>.test.mjs`
(for example `.test-dist/outline.test.mjs`). `--test-name-pattern "<text>"` filters by name.

Two tests need a real flow export and skip without it: `REAL_FLOW=/path/to/flow.json npm test`.

Loading the extension: `chrome://extensions` (or `edge://extensions`) → Developer mode →
Load unpacked → `dist`. After a rebuild, reload the extension **and** reload any open
Power Platform tab — content scripts from the previous build go dead (`chrome.runtime.id`
throws) and the code deliberately removes its own UI rather than reconnecting.

## Architecture

Manifest V3 extension for Power Platform makers. No framework: plain TypeScript, DOM built
with the `h()` helper in `src/sidepanel/dom.ts`, styles in `src/sidepanel/styles.css`.

### Build targets (build.mjs)

Four separate esbuild passes, because the formats differ. Adding an entry point means editing
`build.mjs`, not just adding a file:

- ESM bundles: `background/service-worker`, `sidepanel/main`, `editor/flow-editor`, `editor/page`.
- IIFE: `content/designer`, `content/env-capture` — content scripts cannot be modules.
- IIFE: Monaco's `editor.worker` and `json.worker`, from `node_modules`.
- `static/` plus the two HTML files and `styles.css` are copied in.

`editor/flow-editor.js` (Monaco, large) is **never** bundled into its callers. Both the side
panel and `editor/page.ts` load it at runtime with
`import(chrome.runtime.getURL("editor/flow-editor.js"))`, so it only costs anything when the
editor is opened. `external: ["chrome-extension://*"]` keeps esbuild from inlining it.

### Three UI surfaces, one set of views

The same `mount*(body, situation, actions)` view modules in `src/sidepanel/views/` render in:

1. **Side panel** (`sidepanel/main.ts`) — the Home launcher and full-panel tool views.
2. **In-page pane** — `content/pane.ts` injects a JSON button into the Power Automate designer
   toolbar and opens `editor/index.html?mode=pane&...` as an iframe docked to the right of the
   page (resizable, width remembered).
3. **Full tab** — the same `editor/index.html`, no `mode=pane`, from the editor's Maximize button.

`editor/page.ts` drives surfaces 2 and 3 and reuses the side panel's `Situation` / `ToolActions`
types. A view must not assume it is in the side panel.

Tools that work on a flow designer page prefer the in-page pane: `tools.ts` sends
`powerbench:open-pane` to the tab first and only falls back to `act.openView(...)`.

### Adding a tool

One entry in `src/sidepanel/tools.ts`: group, icon (`sidepanel/icons.ts`), an `availability(s)`
that returns `ready` / `needs(<sentence saying which page>)` / `later`, and `run(s, actions)`.
Availability is decided from `Situation` (parsed page + remembered org URL + tab id); the page
kind comes from `parsePage()` in `src/shared/page.ts`. `test/tools.test.ts` asserts availability
per URL, so new tools belong there too.

### Request routes — the central complication

Three independent sign-ins, never mixed. `src/shared/status.ts` reports all three.

**Dataverse** (`src/shared/dataverse/client.ts`) — the documented Web API, used for solution
flows, the API viewer and copying. A request goes, in order:
1. inside an open tab of the same org via `chrome.scripting.executeScript` (same-origin, the
   cookie always applies), otherwise
2. `topFetch` (`src/shared/top-fetch.ts`), which hands the request to the **service worker**.

Route 2 exists because the editor pane is a frame inside `make.powerautomate.com`, so its own
fetch to `*.dynamics.com` is third-party and the sign-in cookie can be stripped (third-party
cookie blocking, Edge tracking prevention). The service worker is in no page, so its requests
carry cookies like a tab. `serveTopFetch()` only answers the extension's own pages and only for
the Dataverse/SharePoint host allowlist. Do not "simplify" a view back to a direct `fetch`.

A redirect, 401 or status 0 becomes `SignInNeeded`; `src/shared/dataverse/signin.ts` then opens
the **org root** (`https://org.crm5.dynamics.com/`) in a background tab to get SSO. Never an API
path — `/api/data/v9.2/WhoAmI` answers 401 on the same origin and looks like success.

**Power Automate service API** (`api.flow.microsoft.com`, My flows) — undocumented and
unsupported by Microsoft, so every call is confined to `src/shared/flow/flowapi.ts` and marked
"Unsupported API" in the UI. The extension never holds that token. `content/env-capture.ts`
runs in the **page world**, wraps `fetch`/XHR to remember the portal's own `Authorization`
header, and makes the call itself; `content/designer.ts` (isolated world) talks to it over a
private `MessagePort` handed over at `document_start`, before the portal's scripts run, so no
other page script can impersonate it. Messages are re-validated on the isolated side.

**SharePoint** (`src/shared/sharepoint.ts`) — an *optional* host permission, requested on first
use; same tab-first-then-worker pattern.

### Finding the Dataverse address

Environments are identified by environment ID in portal URLs, but Dataverse needs the org host.
`src/shared/discover.ts` reads `performance.getEntriesByType("resource")` from a maker portal
tab (URLs only, never bodies) and picks the most-seen `*.crmN.dynamics.com` host. `designer.ts`
raises the resource-timing buffer to 5000 at document start so the entries survive. Results and
the portal's own environment list are cached in `chrome.storage.local`
(`src/shared/environments.ts`, `src/shared/env-list.ts`). `views/org-form.ts` asks the user only
when discovery fails.

### Flow read/write

`src/shared/flow/load.ts` is the real entry point. `openFlow()` tries Dataverse
(`workflows(id)?$select=clientdata`, falling back to a `workflowidunique` filter), signs in once
on `SignInNeeded`, and falls through to the Flow API for My flows. `LoadedFlow.source`
(`"dataverse" | "flowapi"`) decides every later route, including where backups are keyed.

The `workflowidunique` fallback is not a corner case: a flow URL often carries the installation
id rather than the row id, and `workflows(<url id>)` then 404s. Verified against a live flow.

Every save goes through the same guards — keep them when adding a write path:
local validation (`flow/validate.ts`), a confirm when the flow is On, an optimistic-concurrency
check against `modifiedon` (Dataverse) or `lastModifiedTime` (Flow API) raising `SaveConflict`,
and a local backup of the version being replaced (`flow/backups.ts`, last 10).

`flow/safe-save.ts` handles connection-reference merges, where Power Automate can accept part of
a save: it writes the new steps **with the old keys still listed** first, drops unused keys
second, and if the first write is refused it re-reads and restores. `flow/save-errors.ts` turns
the service's refusals into a readable explanation naming the affected steps.

`flow/connrefs.ts` is the pure core (group by connector, detect duplicates and dangling keys,
repoint, merge) and handles both `OpenApiConnection` and legacy `ApiConnection` steps.

### Staying in step with the designer

`flow/designer-sync.ts` watches the flow's **modified time**, not the designer's requests.
That was tried and does not work: the designer validates through `checkFlowErrors` and
`checkFlowWarnings`, which carry the flow id and would raise false alarms, and the v3 designer
saves through `*.environment.api.powerplatform.com` rather than the Flow API, so the save route
differs per flow type. Polling the server is route-agnostic and also catches changes made by
other people in other tabs. The other direction cannot patch the designer in place, so it
reloads its tab (`powerbench:reload-page`, handled in `content/designer.ts`) and only for tabs
whose URL is that flow's designer.

### Host lists

`static/manifest.json` (`host_permissions`, `content_scripts`, `web_accessible_resources`) and
the host regexes in `src/shared/page.ts` cover commercial, `preview`, and US Gov (`gov`, `high`)
maker portals. Changing one means changing the other; `page.ts` says so in a comment.

## Conventions

- Tests are plain `node:test` + `node:assert/strict` over **pure functions** — parsing, grouping,
  merging, URL building. There is no `chrome` stub; anything touching `chrome.*` is not unit
  tested, so keep logic separable from the API calls that feed it.
- Comments at the top of a file explain *why* (which API, which browser constraint), not what.
  Several of those comments encode hard-won constraints; read them before refactoring.
- User-facing strings are plain sentences that say what to do next ("Open a flow in Power
  Automate to use this."), not error codes or jargon. Sentence case in UI labels.
- Content scripts must never break the portal: every DOM hook is wrapped in `try/catch`, the
  designer button is re-found through a debounced `MutationObserver` (no polling), and there is
  a floating fallback when the undo/redo anchor can't be found.
- Commit subjects are plain sentences describing the change from the user's side, ending with
  the PR number, e.g. `Connection merge saves all or nothing; fix every connector at once (#27)`.
