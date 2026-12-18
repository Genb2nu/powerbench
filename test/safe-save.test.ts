import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { danglingSteps, mergeAll, mergeOntoKey, sameFlow, withKeysKept } from "../src/shared/flow/connrefs";
import { saveAllOrNothing, SaveRefused } from "../src/shared/flow/safe-save";

const DV = "shared_commondataserviceforapps";
const XL = "shared_excelonlinebusiness";
const host = (api: string, key: string) => ({ type: "OpenApiConnection", inputs: { host: { connectionName: key, operationId: "X", apiId: `/providers/Microsoft.PowerApps/apis/${api}` } } });
const ref = (api: string, logical: string, source = "Embedded") => ({ connectionName: `c-${logical}`, source, id: `/providers/Microsoft.PowerApps/apis/${api}`, connectionReferenceLogicalName: logical });
// The shape of a My flows flow left behind by two developers, like the real one.
const flow = JSON.stringify(
  {
    properties: {
      connectionReferences: {
        [DV]: ref(DV, "sn_IRCollab"),
        [`${DV}-1`]: ref(DV, "xdigital_Awards"),
        [`${XL}-1`]: ref(XL, "new_excel", "Invoker"),
        [`${XL}`]: ref(XL, "old_excel"),
      },
      definition: {
        actions: {
          List_rows: host(DV, `${DV}-1`),
          List_rows_1: host(DV, DV),
          Gone: host(DV, `${DV}-2`),
          Get_a_row: host(XL, `${XL}-1`),
          Get_a_row_1: host(XL, XL),
        },
      },
    },
  },
  null,
  2,
);

test("mergeAll: every connector merged, stale keys fixed, nothing left dangling", () => {
  const p = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` });
  assert.equal(p.connectors, 2);
  assert.deepEqual(p.unresolved, []);
  assert.deepEqual(danglingSteps(p.json), []);
  const refs = JSON.parse(p.json).properties.connectionReferences;
  assert.deepEqual(Object.keys(refs).sort(), [`${DV}-1`, `${XL}-1`]);
  assert.equal(refs[`${XL}-1`].source, "Invoker");
  const acts = JSON.parse(p.json).properties.definition.actions;
  for (const a of ["List_rows", "List_rows_1", "Gone"]) assert.equal(acts[a].inputs.host.connectionName, `${DV}-1`);
  for (const a of ["Get_a_row", "Get_a_row_1"]) assert.equal(acts[a].inputs.host.connectionName, `${XL}-1`);
});

test("withKeysKept: first save keeps the old keys, so no step is ever without its key", () => {
  const final = mergeOntoKey(flow, DV, `${DV}-1`).json;
  const first = withKeysKept(final, flow);
  assert.ok(DV in JSON.parse(first).properties.connectionReferences);
  // Worst half-write: the steps refused, the key list kept. Still no dangling key.
  const half = JSON.parse(flow);
  half.properties.connectionReferences = JSON.parse(first).properties.connectionReferences;
  assert.deepEqual(danglingSteps(JSON.stringify(half)).map((d) => d.key), [`${DV}-2`]); // only the one that was already loose
});

function fakeService(start: string, refuse: (json: string, n: number) => boolean, keepOnRefuse: false | "connectionReferences" | "definition") {
  let stored = start;
  const sent: string[] = [];
  return {
    get stored() {
      return stored;
    },
    sent,
    deps: {
      save: async (json: string) => {
        sent.push(json);
        if (refuse(json, sent.length)) {
          if (keepOnRefuse) {
            const s = JSON.parse(stored);
            s.properties[keepOnRefuse] = JSON.parse(json).properties[keepOnRefuse];
            stored = JSON.stringify(s);
          }
          throw new Error("OpenApiOperationParameterValidationFailed GetTable 404");
        }
        stored = json;
        return `t${sent.length}`;
      },
      read: async () => stored,
    },
  };
}

test("saveAllOrNothing: accepted -> steps first with old keys, then keys dropped", async () => {
  const final = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` }).json;
  const svc = fakeService(flow, () => false, false);
  const r = await saveAllOrNothing(svc.deps, flow, final, "t0");
  assert.equal(r.tidied, true);
  assert.equal(svc.sent.length, 2);
  for (const j of svc.sent) assert.deepEqual(danglingSteps(j), []);
  assert.ok(sameFlow(svc.stored, final));
});

test("saveAllOrNothing: refused and nothing kept -> unchanged", async () => {
  const final = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` }).json;
  const svc = fakeService(flow, () => true, false);
  await assert.rejects(saveAllOrNothing(svc.deps, flow, final, "t0"), (e: unknown) => e instanceof SaveRefused && e.outcome === "unchanged");
  assert.ok(sameFlow(svc.stored, flow));
});

test("saveAllOrNothing: refused, connection list kept anyway (what happened live) -> flow still whole", async () => {
  const final = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` }).json;
  const svc = fakeService(flow, () => true, "connectionReferences");
  await assert.rejects(saveAllOrNothing(svc.deps, flow, final, "t0"), (e: unknown) => e instanceof SaveRefused && e.outcome === "unchanged");
  assert.ok(sameFlow(svc.stored, flow));
});

test("saveAllOrNothing: refused but steps kept -> earlier version put back", async () => {
  const final = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` }).json;
  const svc = fakeService(flow, (j) => !sameFlow(j, flow), "definition");
  await assert.rejects(saveAllOrNothing(svc.deps, flow, final, "t0"), (e: unknown) => e instanceof SaveRefused && e.outcome === "restored");
  assert.ok(sameFlow(svc.stored, flow));
});

test("saveAllOrNothing: refuses to send a flow with a step naming a missing key", async () => {
  const bad = JSON.parse(flow);
  delete bad.properties.connectionReferences[DV];
  const svc = fakeService(flow, () => false, false);
  await assert.rejects(saveAllOrNothing(svc.deps, flow, JSON.stringify(bad), "t0"), /doesn't list/);
  assert.equal(svc.sent.length, 0);
});

test("the real Award Data Load export: only List_rows_1 moves, Excel untouched", { skip: !process.env.REAL_FLOW }, () => {
  const real = readFileSync(process.env.REAL_FLOW!, "utf8");
  const p = mergeAll(real, { [DV]: `${DV}-1` });
  assert.deepEqual(danglingSteps(p.json), []);
  assert.deepEqual(JSON.parse(p.json).properties.connectionReferences, JSON.parse(real).properties.connectionReferences);
});

test("sameFlow ignores fields Power Automate fills in itself", () => {
  const b = JSON.parse(flow);
  b.properties.connectionReferences[`${XL}-1`].iconUri = "https://other/icon.png";
  b.properties.connectionReferences[`${XL}-1`].isProcessSimpleApiReferenceConversionAlreadyDone = true;
  assert.ok(sameFlow(JSON.stringify(b), flow));
  b.properties.connectionReferences[`${XL}-1`].connectionName = "another-connection";
  assert.ok(!sameFlow(JSON.stringify(b), flow));
});

test("saveAllOrNothing: refused, re-read differs only in descriptive fields -> unchanged, no put-back", async () => {
  const final = mergeAll(flow, { [DV]: `${DV}-1`, [XL]: `${XL}-1` }).json;
  const svc = fakeService(flow, () => true, false);
  const noisy = JSON.parse(flow);
  noisy.properties.connectionReferences[`${DV}-1`].iconUri = "x";
  svc.deps.read = async () => JSON.stringify(noisy);
  await assert.rejects(saveAllOrNothing(svc.deps, flow, final, "t0"), (e: unknown) => e instanceof SaveRefused && e.outcome === "unchanged");
  assert.equal(svc.sent.length, 1);
});
