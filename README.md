# Powerbench

A browser extension for Power Platform makers and developers. Chrome first, Edge from the same build (Manifest V3).

v1 scope (see the proposal doc):

1. **Flow JSON editor** beside the Power Automate designer, with folding, an action outline and designer sync (all done). Works for solution flows (Dataverse Web API) and My flows (`api.flow.microsoft.com`, unsupported by Microsoft and kept isolated in `src/shared/flow/flowapi.ts`).
2. **Connection reference cleanup** for solution flows: spot duplicate references, merge them, repoint to a chosen connection.
3. **Solution-based API viewer**: pick a solution and table, get the logical name, entity set name, Web API URL and live records.

## Install

1. Download `powerbench-<version>.zip` from the [latest release](https://github.com/Genb2nu/powerbench/releases/latest).
2. Unzip it into a folder you intend to keep. The browser loads the extension from that folder every time it starts, so moving or deleting it afterwards breaks the extension.
3. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
4. Choose **Load unpacked** and pick the unzipped folder: the one with `manifest.json` directly inside it.
5. Click the Powerbench icon to open the side panel. The icon shows an amber dot on pages where Powerbench has tools for you.

Needs Chrome 116 or newer (for the side panel). Edge runs the same build. To update, download the next zip, replace the folder's contents, and press **Reload** on the Powerbench card in `chrome://extensions`.

Powerbench signs in as you do, with the browser's own sign-in, and keeps no tokens. It asks for permission to read `*.sharepoint.com` only the first time you use **SharePoint IDs**.

## Status

- **Home launcher** (done): the side panel opens on a Home page of tool tiles grouped by product (Power Automate, Power Apps, Dataverse, Environment). The group for the page you are on comes first. Tools that need another page are dashed; clicking one says which page it needs. Each tool opens across the whole panel with a **Home** button to come back. Ctrl K searches tools; Esc goes back.
- Quick tools that work now: run history, copy flow ID, open in solution, maker portal, copy app ID, solutions, copy env URL, admin center, copy env ID, and **Open in Web API** (record → `entityset(id)`, system view → `?savedQuery=`, personal view → `?userQuery=`).
- **Designer sync** (done): the editor and the designer no longer drift apart. While the editor is open it re-reads the flow's modified time every 30 seconds, and whenever you come back to the tab, and says so if the flow changed somewhere else (the designer, another tab, another person) with a Reload button; if you have unsaved edits it says plainly that reloading replaces them. After Powerbench saves, it offers to reload the designer, which is still showing the old version, and warns when doing so closes the in-page pane. It watches the flow's modified time rather than the designer's requests: the designer validates through calls that carry the flow ID too, and saves through a different host depending on whether the flow is in a solution.
- **Flow owners** (done): every cloud flow in the environment with who owns it, grouped by owner (biggest first) or as one list, filterable by flow or owner name, each with its state and a button that opens it in Power Automate. Team-owned flows are marked, because there is no one person to ask about those. Read from Dataverse `workflows`.
- **Data sources** (done): what a canvas app connects to. Each app row in Dataverse records the connections it uses and the Dataverse tables it binds to, so Powerbench reads those rather than unpacking the app: connector and tier per connection, the names the app knows each data source by, which SharePoint site each list came from, and every Dataverse table with its logical and entity set name (click to copy). Starts on the app you have open, if any.
- **Autonumber seed** (done): see and reset the autonumber seed on many tables at once, for example after a data migration. Pick a solution (or all tables), tick the columns, and read them together: each shows its current seed and the highest number found on its rows. Type a new seed per column, fill one value into every row, or use the next free number for each. Nothing is written until you confirm the full list of changes; columns are then set one by one with a result for each, and one that fails doesn't undo the others. Warns when a new seed may repeat numbers. Existing rows are never renumbered, and a seed belongs to one environment: it doesn't travel in a solution. Uses `GetAutoNumberSeed` and `SetAutoNumberSeed`.
- **API viewer** (done): pick a solution (or all tables), filter and pick a table, and see its display, logical, entity set, primary ID and primary name (click any to copy). The Web API URL is ready to copy, open in a new tab, or edit and run, with records shown in a table (formatted values where Dataverse sends them). Requests run inside an open tab of the same org when there is one, otherwise straight from the extension with your cookies. If the environment's Dataverse address isn't known yet, the viewer asks for it once.
- **My flows** (flows outside a solution): the editor and Copy to environment also work on these. They are read and saved through Power Automate's own service API (`api.flow.microsoft.com`), which Microsoft doesn't support for direct use, so the editor marks them **Unsupported API**. The calls run inside an open Power Automate tab with the sign-in the portal already uses; Powerbench never stores it. Saving keeps the same checks, the confirm for flows that are on, the outside-edit check (`lastModifiedTime`) and earlier versions. Copying a My flows flow creates a **solution flow** in the target's Dataverse, with a connection reference picked there for each connector; the original flow is unchanged.
- **SharePoint IDs**: pick a SharePoint site (paste any site or file link, or pick a recent one), then a document library and a file, and for a workbook an Excel table; or a list and an item. You get the values the Excel Online (Business) and SharePoint connectors store (`source`, `drive`, `file`, `table`; or `dataset`, `table`, `id`), each with a Copy button, plus a ready `"parameters"` block. In the designer pane it is a tab, with **Insert at cursor in the JSON**. The `drive` ID is computed from the site, web and library IDs; table IDs come from SharePoint's workbook API, with the table name as a fallback (the connector accepts it). Chrome asks once for permission to read `*.sharepoint.com` (optional permission); calls run inside an open SharePoint tab when there is one, else with the browser's SharePoint sign-in.
- **One editor:** on a flow's designer page, the side panel's Flow editor and Copy to env tiles open the in-page pane rather than a second copy in the side panel. The side panel stays the launcher for everything else, and shows the editor on flow pages without the designer (details, run history).
- **JSON button in the designer**: on a flow's designer page Powerbench adds a **JSON** button next to Undo/Redo (floating top right if those can't be found). It opens the Flow editor in a pane on the right of the page, about two-thirds of the window by default; drag its left edge to resize (remembered) or switch to **Full width**. The pane has tabs for JSON, Connection references and Copy to environment. It finds the environment's Dataverse address itself, from the designer's own requests.
- **Flow editor**: loads the whole flow from Dataverse (`workflow.clientdata`: connection references, definition, schema version) into Monaco, with folding, sticky parent headers, and an outline of triggers and actions (If branches and Switch cases included) that follows the cursor. Main toolbar: **Save**, **Validate** (the local checks below, without saving), **Export JSON** (downloads `<flow name>.json`), **Connection references** and **Copy to environment**. Second row: Revert, Copy whole flow, Copy action (the action under the cursor, as `{ "Name": {...} }`), Collapse all, Expand all, and Maximize (opens the same editor full width in its own tab). Editing and **Save** (Ctrl+S): local checks first (JSON errors, one trigger, every `connectionName` present in connectionReferences, `runAfter` targets exist), a confirm for flows that are on, a conflict check against `modifiedon`, and a local backup of the version being replaced (last 10, under **Earlier versions**). Saves PATCH `workflow.clientdata`. **Revert** goes back to the saved version. Monaco is a separate bundle loaded only when the editor opens. It also watches for changes made elsewhere: see Designer sync above.
- **Connection references** (from the editor's toolbar or the pane's tab; no longer a Home tile): lists the references the flow uses, grouped by connector, with display name, owner and how many steps use each; flags connectors with more than one reference (Duplicate) and references missing from the environment. Pick one reference per connector (a service account's is suggested when its name or owner says svc/service) and **Apply and save**: every step for that connector moves to it, unused keys are removed, and the flow is saved with the same checks and backup as the editor. Handles OpenApiConnection and legacy ApiConnection steps.
- **Copy to another environment** (tile, or the editor's "Save a copy to another environment…"): pick a known environment or paste a Dataverse address, match each connection reference to one there (same name first, then a service account's), set the name, and either create the flow (turned off, optionally added to an unmanaged solution, defaulting to one with the same unique name) or update the flow with the same name (its current version is backed up first). Warns about values that may still point at the source: its Dataverse address, SharePoint sites, fixed IDs, child flows. Uses Dataverse only (POST/PATCH `workflows`, `AddSolutionComponent`).

## Develop

```sh
npm install
npm run build      # outputs dist/
npm run watch      # rebuilds on change
npm run typecheck
npm test           # unit tests (Node test runner)
npm run check-dist # checks dist/ is a loadable extension (every manifest path exists)
npm run zip        # build + check + powerbench-<version>.zip, the release file
```

To run one test file: `npm test` once, then `node --test .test-dist/<name>.test.mjs`.
Two tests need a real flow export and skip without one: `REAL_FLOW=/path/to/flow.json npm test`.

Load it: open `chrome://extensions` (or `edge://extensions`), turn on Developer mode, choose **Load unpacked**, and pick the `dist` folder. Click the toolbar icon to open the side panel. After a rebuild, press **Reload** on the extension card and reload any open Power Platform tab: content scripts from the previous build stop working and remove their own buttons.

## Layout

```
static/manifest.json            Manifest V3
src/background/service-worker.ts  Opens the side panel, tracks the open flow, will own API calls
src/content/designer.ts         Runs on make.powerautomate.com, reports the open flow
src/sidepanel/main.ts           Side panel: header, Home launcher, tool views, follows the active tab
src/sidepanel/tools.ts          Tool registry: group, icon, which page each tool needs, what it does
src/sidepanel/icons.ts          Powerbench's own line icons
src/shared/page.ts              Works out the page kind (flow, Power Apps, model-driven record/view) from the URL
src/shared/context.ts           Parses environment, flow and solution IDs from the URL (content script)
src/shared/dataverse/           Dataverse Web API client (read and write), entity set lookup, sign-in
src/sidepanel/views/            Full-panel tool views (API viewer, autonumber seed, flow owners, data sources, SharePoint IDs, editor mount)
src/editor/                     Flow editor (Monaco) bundle and the full-width editor tab
src/shared/flow/                Load/save (Dataverse + Flow API), connection references, copy, validation, backups, outline, designer sync
src/shared/environments.ts      Remembers each environment's Dataverse URL
test/                           Unit tests for page parsing and the launcher
```
