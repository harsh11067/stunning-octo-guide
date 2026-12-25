/** Client for the incident registry: an account's own claim that it was hacked. */
import type { xdr } from "@stellar/stellar-sdk";
import { type QuantaSwitch, type TxResult, specs, unwrap } from "./client.ts";
import { INCIDENT_ERRORS } from "./errors.ts";
import type { RescueAccount, RescueKey } from "./rescue.ts";

export interface IncidentReport {
  authority: string;
  compromised_since_ledger: number;
  disputed_txs: Uint8Array[];
  disputed_destinations: string[];
  evidence_uri: string;
  evidence_hash: Uint8Array;
}
export const INCIDENT_STATUS = ["Open", "Withdrawn", "Resolved"] as const;
export interface Incident {
  account: string;
  report: IncidentReport;
  filed_at_ledger: number;
  /** Index into `INCIDENT_STATUS`. */
  status: number;
  note?: string;
}

export class IncidentRegistry {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }
  async view<T>(fn: string, args: object = {}): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.incidents.funcArgsToScVals(fn, args), INCIDENT_ERRORS);
    return unwrap(specs.incidents.funcResToNative(fn, v)) as T;
  }
  incident = (id: bigint): Promise<Incident | undefined> => this.view("incident", { id });
  incidentsOf = (account: string): Promise<bigint[]> => this.view("incidents_of", { account });

  /** Needs the owner's key: the account refuses to let its hot keys file. */
  async file(account: RescueAccount, report: IncidentReport, key: RescueKey): Promise<TxResult & { id: bigint }> {
    const args = specs.incidents.funcArgsToScVals("file", { account: account.id, report }) as xdr.ScVal[];
    const r = await this.qs.submitter.submit(await account.sign(this.id, "file", args, key));
    return { ...r, id: unwrap(specs.incidents.funcResToNative("file", r.value!)) as bigint };
  }
}
