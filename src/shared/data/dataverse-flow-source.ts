// Solution flows live in the Dataverse workflow table; clientdata holds the
// flow JSON. See https://learn.microsoft.com/power-automate/manage-flows-with-code
import { type FlowDocument, type FlowSource, NotImplementedError } from "./flow-source";

export class DataverseFlowSource implements FlowSource {
  readonly kind = "dataverse" as const;

  constructor(
    private readonly orgUrl: string,
    private readonly workflowId: string,
  ) {}

  async load(): Promise<FlowDocument> {
    // Planned: GET {orgUrl}/api/data/v9.2/workflows({workflowId})?$select=clientdata
    // then JSON.parse(clientdata).properties. Auth route is decided by spike 1.
    throw new NotImplementedError(`Loading flow ${this.workflowId} from ${this.orgUrl}`);
  }

  async save(_doc: FlowDocument): Promise<void> {
    // Planned: PATCH workflows({workflowId}) with the new clientdata and If-Match.
    throw new NotImplementedError("Saving a solution flow");
  }
}
