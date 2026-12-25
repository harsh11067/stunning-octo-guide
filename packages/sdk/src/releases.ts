/** Client for the release registry, and an account's own view of a release. */
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { type CallOptions, type QuantaSwitch, type TxResult, specs, unwrap } from "./client.ts";
import { RELEASE_ERRORS } from "./errors.ts";
import type { ReleasePolicy, Ring, When } from "./rescue.ts";

export interface ReleaseMeta {
  version: string;
  wasm_hash: Uint8Array;
  git_commit: Uint8Array;
  attestation: Uint8Array;
  rebuild_hash: Uint8Array;
  spec_diff_hash: Uint8Array;
  dar_report_hash: Uint8Array;
  deny_to_allow: number;
  rollback_safe: boolean;
  notes_uri: string;
}
export interface Council {
  members: string[];
  threshold: number;
  emergency: number;
}
export const RELEASE_STATUS = ["Proposed", "Scheduled", "Active", "Superseded", "Cancelled"] as const;
export interface Release {
  id: number;
  ring: Ring;
  meta: ReleaseMeta;
  /** Index into `RELEASE_STATUS`. */
  status: number;
  activates: When;
}
export interface RingState {
  wasm: Uint8Array;
  release?: number;
  since: When;
  previous?: Uint8Array;
  scheduled?: number;
}
export interface ScheduledRelease {
  id: number;
  meta: ReleaseMeta;
  notice_secs: bigint;
  activates: When;
  revoked: boolean;
}

export class ReleaseRegistry {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }
  async view<T>(fn: string, args: object = {}): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.releases.funcArgsToScVals(fn, args), RELEASE_ERRORS);
    return unwrap(specs.releases.funcResToNative(fn, v)) as T;
  }
  council = (): Promise<Council> => this.view("council");
  count = (): Promise<number> => this.view("count");
  ring = (ring: Ring): Promise<RingState> => this.view("ring", { ring });
  release = (id: number): Promise<Release | undefined> => this.view("release", { id });
  scheduled = (ring: Ring): Promise<ScheduledRelease | undefined> => this.view("scheduled", { ring });
  approvals = (id: number, who: string[]): Promise<number> => this.view("approvals", { id, who });

  /** Any function. `signers` holds the council members or auditors it needs. */
  call(fn: string, args: object, signers?: CallOptions["signers"]): Promise<TxResult> {
    return this.qs.invoke(this.id, fn, specs.releases.funcArgsToScVals(fn, args) as xdr.ScVal[], { signers }, RELEASE_ERRORS);
  }
}

/** Entries that judging a release may read, for calls a simulation refuses. */
export function registryEntryKeys(registry: string, releases: number, code: Uint8Array): xdr.LedgerKey[] {
  const entry = (key: xdr.ScVal) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({ contract: Address.fromString(registry).toScAddress(), key, durability: xdr.ContractDataDurability.persistent }),
    );
  const ids = Array.from({ length: releases }, (_, i) => entry(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Release"), xdr.ScVal.scvU32(i + 1)])));
  return [...ids, entry(nativeToScVal(code))];
}

/** Why an account with this policy would refuse the release. Empty: it wouldn't. */
export function objections(policy: ReleasePolicy, r: ScheduledRelease, auditorApprovals: number): string[] {
  const out: string[] = [];
  if (r.revoked) out.push("the council has revoked this code");
  if (r.notice_secs < policy.min_notice_secs) out.push("the notice is too short");
  if (auditorApprovals < policy.min_auditors) out.push("not enough of your auditors have approved it");
  if (policy.require_rollback_safe && !r.meta.rollback_safe) out.push("it can't be rolled back safely");
  if (r.meta.deny_to_allow > policy.max_deny_to_allow) out.push(`it allows ${r.meta.deny_to_allow} things that were refused before`);
  return out;
}

