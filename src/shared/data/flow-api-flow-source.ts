// UNSUPPORTED API. My flows are only reachable through api.flow.microsoft.com,
// which Microsoft says is unsupported and may change without notice:
// https://learn.microsoft.com/power-automate/manage-flows-with-code#what-about-the-api-at-apiflowmicrosoftcom
// Keep every call to it inside this file.
import { type FlowDocument, type FlowSource, type ValidationIssue, NotImplementedError } from "./flow-source";

export class FlowApiFlowSource implements FlowSource {
  readonly kind = "flow-api" as const;

  constructor(
    private readonly environmentId: string,
    private readonly flowId: string,
  ) {}

  async load(): Promise<FlowDocument> {
    throw new NotImplementedError(`Loading My flow ${this.flowId} in ${this.environmentId}`);
  }

  async save(_doc: FlowDocument): Promise<void> {
    throw new NotImplementedError("Saving a My flow");
  }

  async validate(_doc: FlowDocument): Promise<ValidationIssue[]> {
    throw new NotImplementedError("Validation through the Flow service");
  }
}
