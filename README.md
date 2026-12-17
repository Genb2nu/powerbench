# Powerbench

A browser extension for Power Platform makers and developers. Chrome first, Edge from the same build (Manifest V3).

v1 scope (see the proposal doc):

1. **Flow JSON editor** beside the Power Automate designer, with folding, an action outline and designer sync. Works for solution flows (Dataverse Web API) and My flows (`api.flow.microsoft.com`, unsupported by Microsoft and kept isolated in `src/shared/data/flow-api-flow-source.ts`).
2. **Connection reference cleanup** for solution flows: spot duplicate references, merge them, repoint to a chosen connection.
3. **Solution-based API viewer**: pick a solution and table, get the logical name, entity set name, Web API URL and live records.

## Status

Shell only: side panel with three empty tabs, a service worker, and a content script that detects which flow is open. No feature is built yet.

## Develop

```sh
npm install
npm run build      # outputs dist/
npm run watch      # rebuilds on change
npm run typecheck
```

Load it: open `chrome://extensions` (or `edge://extensions`), turn on Developer mode, choose **Load unpacked**, and pick the `dist` folder. Click the toolbar icon to open the side panel.

## Layout

```
static/manifest.json            Manifest V3
src/background/service-worker.ts  Opens the side panel, tracks the open flow, will own API calls
src/content/designer.ts         Runs on make.powerautomate.com, reports the open flow
src/sidepanel/                  Side panel UI (Editor, Connections, API viewer)
src/shared/context.ts           Parses environment, flow and solution IDs from the URL
src/shared/environments.ts      Remembers each environment's Dataverse URL
src/shared/data/                FlowSource interface + Dataverse and Flow API adapters (stubs)
```
