/** Client for v2 accounts: the rescue vault, its haven, and its factory. */
import { sha256 } from "@noble/hashes/sha2.js";
import { Address, Keypair, type xdr } from "@stellar/stellar-sdk";
import { concat, utf8 } from "./bytes.ts";
import { type AuthorizedCall, type CallOptions, type ForeignSigner, type QuantaSwitch, type TxResult, specs, transferArgs, unwrap } from "./client.ts";
import { type ErrorNames, RESCUE_ERRORS, RESCUE_FACTORY_ERRORS } from "./errors.ts";
import { PqKey, type PqKeyRef, type PqSignature, type QuantaSig } from "./keys.ts";
import type { WotsKey } from "./wots.ts";

// ---- signatures -------------------------------------------------------------

/** FIPS 204 context of v2 authorizations. It must equal the contract's. */
export const RESCUE_CONTEXT = utf8("quantaswitch-v2");

/** Longest validity the contract accepts, in seconds. */
export const MAX_VALIDITY = { spend: 120, other: 900, breakGlass: 7 * 86_400 };

/** `sha256("QS2" ‖ payload ‖ be32(epoch) ‖ be64(expires_at))` */
export function envelopeMessage(payload: Uint8Array, epoch: number, expiresAt: bigint): Uint8Array {
  if (payload.length !== 32) throw new Error("an authorization payload must be 32 bytes");
  const tail = new DataView(new ArrayBuffer(12));
  tail.setUint32(0, epoch);
  tail.setBigUint64(4, expiresAt);
  return sha256(concat(utf8("QS2"), payload, new Uint8Array(tail.buffer)));
}

/** A key of a v2 account. `epoch` says which of its counters can void it. */
export interface RescueKey {
  epoch: "classical" | "owner" | "none";
  /** What the key may call itself in a rescue call. */
  by: By;
  sign(digest: Uint8Array): QuantaSig | Promise<QuantaSig>;
}

export const rescueKey = {
  classical: (ed: Keypair): RescueKey => ({
    epoch: "classical",
    by: By.classical,
    sign: (m) => ({ tag: "Classical", values: [ed.sign(m)] }),
  }),
  owner: (pq: PqKey): RescueKey => ({
    epoch: "owner",
    by: By.owner,
    sign: (m) => ({ tag: "Pq", values: [pq.sign(m, RESCUE_CONTEXT)] }),
  }),
  both: (ed: Keypair, pq: PqKey): RescueKey => ({
    epoch: "owner",
    by: By.owner,
    sign: (m) => ({ tag: "Hybrid", values: [ed.sign(m), pq.sign(m, RESCUE_CONTEXT)] }),
  }),
  session: (id: number, key: Keypair | PqKey): RescueKey => ({
    epoch: "classical",
    by: By.anyone,
    sign: (m) => ({
      tag: "Session",
      values: [id, key instanceof PqKey ? { tag: "MlDsa", values: [key.sign(m, RESCUE_CONTEXT)] } : { tag: "Ed25519", values: [key.sign(m)] }],
    }),
  }),
  breakGlass: (sheet: WotsKey): RescueKey => ({
    epoch: "none",
    by: By.anyone,
    sign: (m) => ({ tag: "BreakGlass", values: [sheet.sign(m)] }),
  }),
};

export interface Envelope {
  epoch: number;
  expiresAt: bigint;
}

const envelopeType = specs.rescue.getFunc("__check_auth").inputs[1]!.type;

/** Signs payloads for one epoch and expiry, which `RescueAccount` looks up. */
export const sealWith =
  (key: RescueKey, { epoch, expiresAt }: Envelope): ForeignSigner =>
  async (payload) => {
    const inner = await key.sign(envelopeMessage(payload, epoch, expiresAt));
    return specs.rescue.nativeToScVal({ epoch, expires_at: expiresAt, inner }, envelopeType);
  };

// ---- contract types ---------------------------------------------------------

export interface When {
  secs: bigint;
  ledger: number;
}
export interface Approver {
  guardian: string;
  salt: Uint8Array;
}
export type By =
  | { tag: "Classical" }
  | { tag: "Owner" }
  | { tag: "Guardians"; values: [Approver[]] }
  | { tag: "Helper"; values: [string] }
  | { tag: "Anyone" };
export const By = {
  classical: { tag: "Classical" } as By,
  owner: { tag: "Owner" } as By,
  anyone: { tag: "Anyone" } as By,
  helper: (who: string): By => ({ tag: "Helper", values: [who] }),
  guardians: (list: Approver[]): By => ({ tag: "Guardians", values: [list] }),
};

export const TIERS = ["Session", "Ed25519 key", "Owner's key", "Guardians", "Break-glass"] as const;
export const CAN = { freeze: 1, sweep: 2, pin: 4 } as const;
export const RING = { canary: 0, stable: 1 } as const;
export type Ring = (typeof RING)[keyof typeof RING];

export interface Cap {
  token: string;
  per_day: bigint;
}
export interface GuardianSet {
  commitments: Uint8Array[];
  threshold: number;
  delay_days: number;
}
export interface Helper {
  who: string;
  can: number;
}
export type CodeMode = { tag: "Pinned" } | { tag: "Following"; values: [Ring] };
export interface ReleasePolicy {
  min_notice_secs: bigint;
  auditors: string[];
  min_auditors: number;
  require_rollback_safe: boolean;
  max_deny_to_allow: number;
}
/** Accepts any release that isn't revoked. */
export const ANY_RELEASE: ReleasePolicy = { min_notice_secs: 0n, auditors: [], min_auditors: 0, require_rollback_safe: false, max_deny_to_allow: 0xffffffff };

export interface RescueInit {
  classical?: Uint8Array;
  pq: PqKeyRef;
  breakglass_root?: Uint8Array;
  canaries: string[];
  classical_sunset?: number;
  budgets: Cap[];
  guardians: GuardianSet;
  haven?: string;
  helpers: Helper[];
  registry?: string;
  code: CodeMode;
  release_policy: ReleasePolicy;
  hybrid_days: number;
  day_secs: bigint;
}

export type Change =
  | { tag: "Haven" | "Trust" | "Untrust"; values: [string] }
  | { tag: "Guardians"; values: [GuardianSet] }
  | { tag: "Budget"; values: [Cap] }
  | { tag: "Canaries"; values: [string[]] }
  | { tag: "Sunset"; values: [number] }
  | { tag: "OwnerKey"; values: [PqKeyRef] }
  | { tag: "BreakGlass" | "UnpinTo"; values: [Uint8Array] }
  | { tag: "Helpers"; values: [Helper[]] }
  | { tag: "ReleasePolicy"; values: [ReleasePolicy] }
  | { tag: "Follow"; values: [Ring] }
  | { tag: "TwoKeys"; values: [boolean] };

export interface QueuedPayment {
  id: bigint;
  token: string;
  to: string;
  amount: bigint;
  kind: { tag: "Transfer" } | { tag: "Approve"; values: [number] };
  tier: number;
  ready: When;
  expires: When;
  /** A second key agreed to it. It has to in an account with `two_keys`. */
  confirmed: boolean;
}
export interface PendingChange {
  id: bigint;
  change: Change;
  tier: number;
  ready: When;
  expires: When;
}
export interface RescueConfig {
  phase: number;
  classical?: Uint8Array;
  pq: PqKeyRef;
  breakglass_root?: Uint8Array;
  canaries: string[];
  classical_sunset?: number;
  lockdown: { tag: string };
  hybrid_until: When;
  classical_epoch: number;
  owner_epoch: number;
  haven?: string;
  trusted: string[];
  helpers: Helper[];
  freeze: { tier: number; until: When; liftable: When };
  contested_until: When;
  registry?: string;
  code: CodeMode;
  release_policy: ReleasePolicy;
  /** Money goes to an unknown address only if two different keys want it. */
  two_keys: boolean;
  day_secs: bigint;
}
export interface Stage {
  stage: number;
  missing: number[];
}
export const STAGES = ["Exposed", "Protected", "Sovereign"] as const;
/** What each `Gap` of the contract asks for. */
export const GAPS: Record<number, string> = {
  1: "a break-glass sheet",
  2: "two guardians",
  3: "a canary",
  4: "a sunset date for the Ed25519 key",
  5: "no Ed25519 key",
  6: "a haven",
  7: "release rules with two weeks' notice and an auditor",
  8: "a real-time clock",
};

export const reached = (w: When, now: { secs: bigint; ledger: number }): boolean => now.secs >= w.secs && now.ledger >= w.ledger;

/** `sha256("QSG" ‖ xdr(guardian) ‖ salt)`: what an account stores of a guardian. */
export const guardianCommitment = ({ guardian, salt }: Approver): Uint8Array =>
  sha256(concat(utf8("QSG"), Address.fromString(guardian).toScVal().toXdr(), salt));

// ---- account ----------------------------------------------------------------

/** Error codes of the built-in token, which overlap with the account's. */
const TOKEN_ERRORS: Record<number, string> = { 6: "AccountMissing", 8: "NegativeAmount", 10: "InsufficientBalance", 11: "BalanceNotAuthorized", 13: "TrustlineMissing" };

export interface RescueCall {
  /** Seconds a signature stays valid. The default is short on purpose. */
  validFor?: number;
  /** Other accounts that must authorize the same call. */
  signers?: CallOptions["signers"];
}

export class RescueAccount {
  readonly qs: QuantaSwitch;
  readonly id: string;
  readonly #tokens: Set<string>;

  /** `tokens` lets errors of a token be told from errors of the account. */
  constructor(qs: QuantaSwitch, id: string, tokens: string[] = []) {
    this.qs = qs;
    this.id = id;
    this.#tokens = new Set(tokens);
  }

  readonly names: ErrorNames = (code, contract) => (contract && this.#tokens.has(contract) ? TOKEN_ERRORS[code] : RESCUE_ERRORS.get(code));

  async view<T>(fn: string, args: object = {}): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.rescue.funcArgsToScVals(fn, args), this.names);
    return unwrap(specs.rescue.funcResToNative(fn, v)) as T;
  }
  config = (): Promise<RescueConfig> => this.view("config");
  queue = (): Promise<QueuedPayment[]> => this.view("queue");
  pending = (): Promise<PendingChange[]> => this.view("pending");
  atRiskNow = (): Promise<Cap[]> => this.view("at_risk_now");
  stage = (): Promise<Stage> => this.view("security_stage");
  code = (): Promise<{ mode: CodeMode; wasm?: Uint8Array; version: string }> => this.view("code");

  prove(key: PqKey): PqSignature {
    return key.proveFor(this.id, this.qs.passphrase);
  }

  /**
   * An epoch and expiry for a signature made now. It uses the time of the last
   * ledger, because the contract does and a computer's clock may be wrong.
   */
  async seal(key: RescueKey, validFor: number): Promise<Envelope> {
    const [now, cfg] = await Promise.all([this.qs.server.getLatestLedger(), key.epoch === "none" ? undefined : this.config()]);
    return {
      epoch: cfg ? (key.epoch === "owner" ? cfg.owner_epoch : cfg.classical_epoch) : 0,
      expiresAt: BigInt(now.closeTime) + BigInt(validFor),
    };
  }

  /** Signs a call with this account's key. Send it with `qs.submitter`. */
  async sign(contract: string, fn: string, args: xdr.ScVal[], key: RescueKey, o: RescueCall = {}): Promise<AuthorizedCall> {
    const outside = contract !== this.id;
    const envelope = await this.seal(key, o.validFor ?? (key.epoch === "none" ? MAX_VALIDITY.breakGlass - 3_600 : outside ? 100 : 300));
    return this.qs.authorize(contract, fn, args, { signers: { ...o.signers, [this.id]: sealWith(key, envelope) } }, this.names);
  }

  /** The same for a call that is refused before it asks for a signature. */
  async signRefused(fn: string, args: object, key: RescueKey): Promise<AuthorizedCall> {
    const sealed = sealWith(key, await this.seal(key, 100));
    return this.qs.authorizeUnrecorded(this.id, fn, specs.rescue.funcArgsToScVals(fn, args), this.id, sealed, this.names);
  }

  async call(fn: string, args: object, key: RescueKey, o?: RescueCall): Promise<TxResult> {
    return this.qs.submitter.submit(await this.sign(this.id, fn, specs.rescue.funcArgsToScVals(fn, args), key, o));
  }

  /** A call that this account's own keys don't sign. */
  outside(fn: string, args: object, signers: CallOptions["signers"] = {}): Promise<TxResult> {
    return this.qs.invoke(this.id, fn, specs.rescue.funcArgsToScVals(fn, args), { signers }, this.names);
  }

  // Money

  /** Pays at once, from the instant budget. */
  async pay(token: string, to: string, amount: bigint, key: RescueKey, o?: RescueCall): Promise<TxResult> {
    return this.qs.submitter.submit(await this.sign(token, "transfer", transferArgs(this.id, to, amount), key, o));
  }
  async queueTransfer(token: string, to: string, amount: bigint, key: RescueKey): Promise<TxResult & { id: bigint }> {
    const r = await this.call("queue_transfer", { by: key.by, token, to, amount }, key);
    return { ...r, id: unwrap(specs.rescue.funcResToNative("queue_transfer", r.value!)) as bigint };
  }
  /** Agrees to a payment that another key started. */
  confirm(id: bigint, key: RescueKey): Promise<TxResult> {
    return this.call("confirm", { by: key.by, id }, key);
  }
  /** Permissionless once the delay is over. */
  executeQueued(id: bigint): Promise<TxResult> {
    return this.outside("execute_queued", { id });
  }

  // Rescue

  /** Undoes everything this key can undo, voids signatures, and freezes. */
  itWasntMe(key: RescueKey): Promise<TxResult> {
    return this.call("stop", { by: key.by }, key);
  }
  cancel(id: bigint, key: RescueKey): Promise<TxResult> {
    return this.call("cancel", { by: key.by, id }, key);
  }
  freeze(key: RescueKey): Promise<TxResult> {
    return this.call("freeze", { by: key.by }, key);
  }
  unfreeze(key: RescueKey): Promise<TxResult> {
    return this.call("unfreeze", { by: key.by }, key);
  }
  bumpEpoch(key: RescueKey): Promise<TxResult> {
    return this.call("bump_epoch", { by: key.by }, key);
  }
  sweepToHaven(tokens: string[], key: RescueKey): Promise<TxResult> {
    return this.call("sweep_to_haven", { by: key.by, tokens }, key);
  }

  // Settings

  /** Resolves to the id to apply it by, or `undefined` if it applied at once. */
  async propose(change: Change, key: RescueKey): Promise<TxResult & { id?: bigint }> {
    const r = await this.call("propose", { by: key.by, change }, key);
    return { ...r, id: (unwrap(specs.rescue.funcResToNative("propose", r.value!)) as bigint | undefined) ?? undefined };
  }
  proposeKey(next: PqKey, key: RescueKey): Promise<TxResult> {
    return this.call("propose_key", { by: key.by, key: next.ref, pop: this.prove(next) }, key);
  }
  /** Permissionless once the delay is over. */
  applyPending(id: bigint): Promise<TxResult> {
    return this.outside("apply_pending", { id });
  }
  pin(key: RescueKey): Promise<TxResult> {
    return this.call("pin", { by: key.by }, key);
  }
  /** Permissionless. */
  pinIfPolicyViolated(): Promise<TxResult> {
    return this.outside("pin_if_policy_violated", {});
  }

  // Guardians and break-glass

  /** `guardians` holds each one's salt and whatever signs for it. */
  byGuardians(fn: string, args: object, guardians: (Approver & { signer: Keypair | ForeignSigner })[]): Promise<TxResult> {
    const list = guardians.map(({ guardian, salt }) => ({ guardian, salt }));
    const signers = Object.fromEntries(guardians.map((g) => [g.guardian, g.signer]));
    const who = fn === "recovery_initiate" ? { approvers: list } : { by: By.guardians(list) };
    return this.outside(fn, { ...who, ...args }, signers);
  }
  recoveryInitiate(next: PqKey, guardians: (Approver & { signer: Keypair | ForeignSigner })[], newRoot?: Uint8Array): Promise<TxResult> {
    return this.byGuardians("recovery_initiate", { new_pq: next.ref, pop: this.prove(next), new_breakglass_root: newRoot }, guardians);
  }
  breakglassRotate(next: PqKey, newRoot: Uint8Array, sheet: WotsKey, then?: Change): Promise<TxResult> {
    return this.call("breakglass_rotate", { new_pq: next.ref, pop: this.prove(next), new_root: newRoot, then }, rescueKey.breakGlass(sheet));
  }
}

// ---- factory ----------------------------------------------------------------

export class RescueFactory {
  readonly qs: QuantaSwitch;
  readonly id: string;
  constructor(qs: QuantaSwitch, id: string) {
    this.qs = qs;
    this.id = id;
  }
  /** The address `deploy` will use. It commits to all of `init`. */
  async predict(salt: Uint8Array, init: RescueInit): Promise<string> {
    const v = await this.qs.read(this.id, "predict", specs.rescueFactory.funcArgsToScVals("predict", { salt, init }), RESCUE_FACTORY_ERRORS);
    return specs.rescueFactory.funcResToNative("predict", v) as string;
  }
  async deploy(salt: Uint8Array, init: RescueInit, pq: PqKey): Promise<TxResult & { account: RescueAccount }> {
    const id = await this.predict(salt, init);
    const args = specs.rescueFactory.funcArgsToScVals("deploy", { salt, init, pop: pq.proveFor(id, this.qs.passphrase) });
    const r = await this.qs.invoke(this.id, "deploy", args, undefined, RESCUE_FACTORY_ERRORS);
    return { ...r, account: new RescueAccount(this.qs, id, init.budgets.map((b) => b.token)) };
  }
  /** Deploys a hot account and its haven together. Sets `hot.haven`. */
  async deployPair(
    salt: Uint8Array,
    hot: { init: Omit<RescueInit, "haven">; pq: PqKey },
    haven: { init: RescueInit; pq: PqKey },
  ): Promise<TxResult & { hot: RescueAccount; haven: RescueAccount }> {
    const cold = await this.predict(salt, haven.init);
    const init: RescueInit = { ...hot.init, haven: cold };
    const id = await this.predict(salt, init);
    const args = specs.rescueFactory.funcArgsToScVals("deploy_pair", {
      salt,
      hot: init,
      hot_pop: hot.pq.proveFor(id, this.qs.passphrase),
      haven: haven.init,
      haven_pop: haven.pq.proveFor(cold, this.qs.passphrase),
    });
    const r = await this.qs.invoke(this.id, "deploy_pair", args, undefined, RESCUE_FACTORY_ERRORS);
    const tokens = init.budgets.map((b) => b.token);
    return { ...r, hot: new RescueAccount(this.qs, id, tokens), haven: new RescueAccount(this.qs, cold, tokens) };
  }
}
