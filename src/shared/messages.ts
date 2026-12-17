// Messages passed between the content script, side panel and service worker.
import type { FlowContext } from "./context";

export type Message =
  | { type: "flow-context"; context: FlowContext | null }
  | { type: "get-flow-context" }
  | { type: "designer-selection"; actionTitle: string | null };

export type FlowContextResponse = { context: FlowContext | null };
