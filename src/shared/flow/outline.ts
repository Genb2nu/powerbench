// Builds the action outline of a flow from its JSON text, with the text offset of
// each trigger and action so the editor can jump to it, fold it or copy it.

import { findNodeAtLocation, getNodeValue, parseTree, type Node } from "jsonc-parser";

export type OutlineItem = {
  name: string;
  kind: "trigger" | "action" | "branch";
  /** The action's "type", for example "OpenApiConnection" or "Scope". */
  type?: string;
  /** Offset and length of the whole `"Name": { ... }` property in the text. */
  offset: number;
  length: number;
  children: OutlineItem[];
};

/** Where the definition sits: inside clientdata (properties.definition) or bare. */
function definitionNode(root: Node): Node | undefined {
  return findNodeAtLocation(root, ["properties", "definition"]) ?? (findNodeAtLocation(root, ["actions"]) ? root : undefined);
}

export function buildOutline(text: string): OutlineItem[] {
  const root = parseTree(text);
  if (!root) return [];
  const def = definitionNode(root);
  if (!def) return [];
  const items: OutlineItem[] = [];
  const triggers = findNodeAtLocation(def, ["triggers"]);
  for (const p of properties(triggers)) items.push(item(p, "trigger"));
  items.push(...actionsOf(findNodeAtLocation(def, ["actions"])));
  return items;
}

function properties(obj: Node | undefined): Node[] {
  return obj?.type === "object" ? (obj.children ?? []).filter((c) => c.type === "property") : [];
}

function item(prop: Node, kind: OutlineItem["kind"]): OutlineItem {
  const [key, value] = prop.children ?? [];
  const typeNode = value ? findNodeAtLocation(value, ["type"]) : undefined;
  return {
    name: String(key?.value ?? ""),
    kind,
    type: typeNode ? String(getNodeValue(typeNode)) : undefined,
    offset: prop.offset,
    length: prop.length,
    children: [],
  };
}

function actionsOf(actions: Node | undefined): OutlineItem[] {
  return properties(actions).map((p) => {
    const it = item(p, "action");
    const value = p.children?.[1];
    if (value) it.children = nested(value);
    return it;
  });
}

/** Child actions of containers: Scope/Foreach/Until (actions), If (actions + else), Switch (cases + default). */
function nested(action: Node): OutlineItem[] {
  const out: OutlineItem[] = [];
  const type = String(getNodeValue(findNodeAtLocation(action, ["type"]) ?? ({ value: "" } as Node)) ?? "");
  const inner = actionsOf(findNodeAtLocation(action, ["actions"]));
  const elseActions = findNodeAtLocation(action, ["else", "actions"]);
  if (type.toLowerCase() === "if" || elseActions) {
    const yes = findNodeAtLocation(action, ["actions"]);
    if (yes) out.push(branch("True", yes, inner));
    const elseNode = findNodeAtLocation(action, ["else"]);
    if (elseNode) out.push(branch("False", elseNode, actionsOf(elseActions)));
    return out;
  }
  out.push(...inner);
  for (const c of properties(findNodeAtLocation(action, ["cases"]))) {
    const caseActions = c.children?.[1] ? findNodeAtLocation(c.children[1], ["actions"]) : undefined;
    out.push({ ...item(c, "branch"), name: `Case ${String(c.children?.[0]?.value ?? "")}`, type: undefined, children: actionsOf(caseActions) });
  }
  const def = findNodeAtLocation(action, ["default"]);
  if (def) out.push(branch("Default", def, actionsOf(findNodeAtLocation(def, ["actions"]))));
  return out;
}

function branch(name: string, node: Node, children: OutlineItem[]): OutlineItem {
  const prop = node.parent?.type === "property" ? node.parent : node;
  return { name, kind: "branch", offset: prop.offset, length: prop.length, children };
}

/** The innermost trigger or action whose text contains `offset`. */
export function itemAt(items: OutlineItem[], offset: number): OutlineItem | undefined {
  for (const it of items) {
    if (offset >= it.offset && offset < it.offset + it.length) {
      return itemAt(it.children, offset) ?? (it.kind === "branch" ? undefined : it);
    }
  }
  return undefined;
}

/** `{ "Name": { ... } }` for one trigger or action, pretty-printed, ready to paste. */
export function itemJson(text: string, it: OutlineItem): string {
  const prop = JSON.parse(`{${text.slice(it.offset, it.offset + it.length)}}`) as Record<string, unknown>;
  return JSON.stringify(prop, null, 2);
}

export function flatten(items: OutlineItem[], depth = 0): { item: OutlineItem; depth: number }[] {
  return items.flatMap((it) => [{ item: it, depth }, ...flatten(it.children, depth + 1)]);
}
