// One interface for loading and saving a flow, with two implementations:
// - DataverseFlowSource: solution flows, through the documented Dataverse Web API.
// - FlowApiFlowSource: My flows, through api.flow.microsoft.com, which Microsoft
//   documents as unsupported. Kept isolated so a breaking change there only
//   affects that path.

export type FlowDocument = {
  /** connectionReferences plus definition, as shown in the editor. */
  connectionReferences: Record<string, unknown>;
  definition: Record<string, unknown>;
};

export type ValidationIssue = {
  severity: "error" | "warning";
  operation?: string;
  message: string;
};

export interface FlowSource {
  readonly kind: "dataverse" | "flow-api";
  load(): Promise<FlowDocument>;
  save(doc: FlowDocument): Promise<void>;
  /** Not every source can validate; Dataverse has no validation endpoint. */
  validate?(doc: FlowDocument): Promise<ValidationIssue[]>;
}

export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`${what} is not built yet.`);
  }
}
