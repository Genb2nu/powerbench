// Checks a flow's JSON before it is saved. These are local checks only: they catch
// broken JSON and the mistakes that most often break a pasted or hand-edited flow.
// Power Automate's own validation (the Validate button) is a separate, later step.

import { findNodeAtLocation, getNodeValue, parseTree, printParseErrorCode, type Node, type ParseError } from "jsonc-parser";

export type Problem = { message: string; offset: number; length: number; severity: "error" | "warning" };

export function validateFlowJson(text: string, opts: { myFlow?: boolean } = {}): Problem[] {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { allowTrailingComma: false, disallowComments: true });
  if (errors.length || !root) {
    return errors.slice(0, 5).map((e) => ({
      message: `JSON error: ${printParseErrorCode(e.error)}`,
      offset: e.offset,
      length: Math.max(e.length, 1),
      severity: "error",
    }));
  }

  const problems: Problem[] = [];
  const at = (n: Node | undefined) => ({ offset: n?.offset ?? 0, length: n?.length ?? 1 });
  const err = (message: string, n?: Node) => problems.push({ message, severity: "error", ...at(n) });
  const warn = (message: string, n?: Node) => problems.push({ message, severity: "warning", ...at(n) });

  const props = findNodeAtLocation(root, ["properties"]);
  if (props?.type !== "object") {
    err('The flow must have a "properties" object (the whole clientdata, not only the definition).', root);
    return problems;
  }
  const def = findNodeAtLocation(props, ["definition"]);
  if (def?.type !== "object") err('"properties.definition" is missing.', props);
  const refs = findNodeAtLocation(props, ["connectionReferences"]);
  if (refs && refs.type !== "object") err('"properties.connectionReferences" must be an object.', refs);
  if (!opts.myFlow && !findNodeAtLocation(root, ["schemaVersion"])) warn('"schemaVersion" is missing; Power Automate expects "1.0.0.0".', root);
  if (def?.type !== "object") return problems;

  const triggers = findNodeAtLocation(def, ["triggers"]);
  if (triggers?.type !== "object" || !triggers.children?.length) err("The flow needs exactly one trigger.", triggers ?? def);
  else if (triggers.children.length > 1) err("A flow can only have one trigger.", triggers);
  const actions = findNodeAtLocation(def, ["actions"]);
  if (actions && actions.type !== "object") err('"actions" must be an object.', actions);

  // Every connectionName used by a trigger or action must be a key in connectionReferences.
  const known = new Set((refs?.children ?? []).map((p) => String(p.children?.[0]?.value)));
  walk(def, (n) => {
    if (n.type === "property" && n.children?.[0]?.value === "connectionName" && n.parent?.parent?.children?.[0]?.value === "host") {
      const v = n.children[1];
      const name = v ? getNodeValue(v) : undefined;
      if (typeof name === "string" && !known.has(name)) {
        err(`Connection "${name}" is used here but missing from properties.connectionReferences.`, v);
      }
    }
  });

  // runAfter must point at an action that exists at the same level.
  walk(def, (n) => {
    if (n.type !== "property" || n.children?.[0]?.value !== "runAfter") return;
    const siblings = n.parent?.parent?.parent; // runAfter -> action object -> action property -> actions object
    const names = new Set((siblings?.children ?? []).map((p) => String(p.children?.[0]?.value)));
    for (const dep of n.children?.[1]?.children ?? []) {
      const depName = String(dep.children?.[0]?.value);
      if (!names.has(depName)) err(`runAfter points at "${depName}", which isn't an action at this level.`, dep);
    }
  });

  return problems;
}

function walk(n: Node, visit: (n: Node) => void): void {
  visit(n);
  for (const c of n.children ?? []) walk(c, visit);
}
