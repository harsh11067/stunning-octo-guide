/**
 * Version 3 of the account: what a signature is allowed to mean. Rules about
 * destinations, the verifier's second word, plans with a checked result, and
 * keys for agents with traps among them.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { Address, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import { concat, fromHex, utf8 } from "./bytes.ts";
import { specs } from "./client.ts";
import { PqKey, type PqKeyRef } from "./keys.ts";
import type { When } from "./rescue.ts";

/** FIPS 204 context of the verifier's signatures. It must equal the contract's. */
export const WITNESS_CONTEXT = utf8("quantaswitch-witness-v3");

export const DANGER = { newPayee: 1, large: 2, approve: 4, calls: 8, settings: 16, code: 32, all: 63 } as const;
/** What each danger means, in the words that the verifier uses too. */
export const DANGERS: readonly { flag: number; name: string; why: string }[] = [
  { flag: 1, name: "New destination", why: "this account has never paid this address" },
  { flag: 2, name: "Through the queue", why: "more than a day's budget, or a first payment" },
  { flag: 4, name: "Allowance", why: "someone else may take money later, without asking again" },
  { flag: 8, name: "Other contracts", why: "another program acts in this account's name" },
  { flag: 16, name: "Control", why: "this changes who controls the account, or how" },
  { flag: 32, name: "Program", why: "this changes the program that the account runs" },
];

export interface Shield {
  /** Pays at once only where it has paid before. Calls others only through `execute`. */
  known_only: boolean;
  /** Freezes once this share of a day's budget has left: 10 to 100, or 0 for never. */
  trip_percent: number;
  /** Freezes at this many payments within an hour: 3 or more, or 0 for never. */
  trip_count: number;
  /** At most one. */
  witness: { key: PqKeyRef; flags: number }[];
  /** A recovery brings the money to the haven before the new key gets anything. */
  landing: boolean;
  /** The code that guardians who are contracts are expected to run. */
  guardian_code: { commitment: Uint8Array; wasm: Uint8Array }[];
}
export const NO_SHIELD: Shield = { known_only: false, trip_percent: 0, trip_count: 0, witness: [], landing: false, guardian_code: [] };
/** What the app proposes: everything that needs no second device. */
export const FULL_SHIELD: Shield = { ...NO_SHIELD, known_only: true, trip_percent: 80, trip_count: 5, landing: true };

export interface Breaker {
  payments: number;
  resets: When;
  until: When;
  liftable: When;
}

// ---- plans ------------------------------------------------------------------

/** One call, and what it may do further down in the account's name. */
export interface PlanCall {
  contract: string;
  func: string;
  args: xdr.ScVal[];
  grants: PlanCall[];
}
/** `after − before ≥ min_change`, checked by the account on its real balance. */
export interface Bound {
  asset: string;
  min_change: bigint;
}
export interface Plan {
  calls: PlanCall[];
  bounds: Bound[];
}
export const call = (contract: string, func: string, args: xdr.ScVal[], grants: PlanCall[] = []): PlanCall => ({ contract, func, args, grants });
export const mostOut = (asset: string, amount: bigint): Bound => ({ asset, min_change: -amount });
export const leastIn = (asset: string, amount: bigint): Bound => ({ asset, min_change: amount });

// ---- the second program -----------------------------------------------------

/** `sha256("QS3W" ‖ digest ‖ be32(flags))`. The owner's key signs `digest`. */
export function witnessMessage(digest: Uint8Array, flags: number): Uint8Array {
  if (digest.length !== 32) throw new Error("a digest must be 32 bytes");
  const tail = new DataView(new ArrayBuffer(4));
  tail.setUint32(0, flags);
  return sha256(concat(utf8("QS3W"), digest, new Uint8Array(tail.buffer)));
}

/**
 * Asks the verifier: a signed request goes in, the same request with a second
 * signature comes out. It has to be another program on another machine.
 */
export type Verifier = (entry: Uint8Array) => Promise<Uint8Array>;

/** Runs `ask`, and makes sure that only the signature has changed. */
export async function coSigned(entry: xdr.SorobanAuthorizationEntry, ask: Verifier): Promise<xdr.SorobanAuthorizationEntry> {
  const back = xdr.SorobanAuthorizationEntry.fromXdr(await ask(entry.toXdr()));
  if (bare(back) !== bare(entry)) throw new Error("the verifier sent back a different request");
  return back;
}

function bare(entry: xdr.SorobanAuthorizationEntry): string {
  const e = entry.toJson() as { credentials: Record<string, { signature?: unknown }> };
  for (const c of Object.values(e.credentials)) delete c.signature;
  return JSON.stringify(e);
}

// ---- agents and traps -------------------------------------------------------

export type AgentKey = { tag: "Ed25519"; values: [Uint8Array] } | { tag: "MlDsa"; values: [PqKeyRef] };
export const agentKey = (key: Keypair | PqKey): AgentKey => (key instanceof PqKey ? { tag: "MlDsa", values: [key.ref] } : { tag: "Ed25519", values: [key.rawPublicKey()] });

export interface MandateParams {
  key_hash: Uint8Array;
  tag: Uint8Array;
  purpose: Uint8Array;
  /** Empty: anyone, within `limits`. */
  payees: string[];
  calls: { contract: string; func: string }[];
  limits: { token: string; per_day: bigint; each: bigint }[];
  ttl_secs: bigint;
}
export interface Mandate {
  key_hash: Uint8Array;
  tag: Uint8Array;
  purpose: Uint8Array;
  payees: string[];
  calls: { contract: string; func: string }[];
  limits: { token: string; per_day: bigint; spent: bigint; resets: When }[];
  each: bigint[];
  expires_at: bigint;
  used: boolean;
  rested: When;
}

const signatureType = specs.rescue.getFunc("__check_auth").inputs[1]!.type;
const accountXdr = (account: string) => Address.fromString(account).toScVal().toXdr();

/** `sha256("QSMK" ‖ xdr(account) ‖ xdr(key))`: what is on chain before a key is used. */
export function mandateKeyHash(account: string, key: AgentKey): Uint8Array {
  // The key's own encoding, taken from a signature that carries it.
  const sig = { epoch: 0, expires_at: 0n, inner: { tag: "Mandate", values: [0, key, { tag: "Ed25519", values: [new Uint8Array(64)] }] } };
  const v = specs.rescue.nativeToScVal(sig, signatureType);
  if (v.type !== "scvMap") throw new Error("unreachable");
  const inner = v.map!.find((e) => e.key.type === "scvSymbol" && String(e.key.sym) === "inner")!.val;
  if (inner.type !== "scvVec") throw new Error("unreachable");
  return sha256(concat(utf8("QSMK"), accountXdr(account), inner.vec![2]!.toXdr()));
}

/** `sha256("QSHK" ‖ xdr(account) ‖ key_hash ‖ secret)` */
export const tripwireTag = (account: string, keyHash: Uint8Array, secret: Uint8Array): Uint8Array => sha256(concat(utf8("QSHK"), accountXdr(account), keyHash, secret));

export type MandateOf = Omit<MandateParams, "key_hash" | "tag" | "purpose"> & { purpose: string };

/** A mandate for an agent. Its tag is random, and so says nothing. */
export const realMandate = (account: string, key: Keypair | PqKey, m: MandateOf): MandateParams => ({
  ...m,
  key_hash: mandateKeyHash(account, agentKey(key)),
  tag: crypto.getRandomValues(new Uint8Array(32)),
  purpose: sha256(utf8(m.purpose)),
});

/**
 * A mandate nobody is meant to use. Leave `key` where thieves look, and give
 * `secret` to the watchtower. Give it the same limits as a real one: a trap
 * that looks different is no trap.
 */
export function plantedMandate(account: string, key: Keypair | PqKey, m: MandateOf, secret: Uint8Array = crypto.getRandomValues(new Uint8Array(32))): { params: MandateParams; secret: Uint8Array } {
  const params = realMandate(account, key, m);
  return { params: { ...params, tag: tripwireTag(account, params.key_hash, secret) }, secret };
}

// ---- lookalikes -------------------------------------------------------------

/** Characters that two addresses share at the front and at the back. */
export function commonEnds(a: string, b: string): { front: number; back: number } {
  let front = 0;
  while (front < a.length && a[front] === b[front]) front++;
  let back = 0;
  while (back < a.length - front && a.at(-1 - back) === b.at(-1 - back)) back++;
  return { front, back };
}

/**
 * The known address that `who` was made to resemble. People compare both ends
 * of an address, so attackers compute addresses with the same ends, and put
 * them into the history where they get copied from.
 */
export function lookalike(who: string, known: Iterable<string>): string | undefined {
  const base = baseOf(who);
  for (const k of known) {
    const other = baseOf(k);
    if (other === base || other.length !== base.length) continue;
    const { front, back } = commonEnds(base, other);
    if (front >= 4 && back >= 4) return k;
  }
  return undefined;
}

/** The account behind an `M…` address, or the address itself. */
export const baseOf = (who: string): string =>
  StrKey.isValidMed25519PublicKey(who) ? StrKey.encodeEd25519PublicKey(StrKey.decodeMed25519PublicKey(who).subarray(0, 32)) : who;

/** Splits an `M…` address into what `queue_transfer_id` wants. */
export function splitMuxed(who: string): { to: string; number: bigint } | undefined {
  if (!StrKey.isValidMed25519PublicKey(who)) return undefined;
  const raw = StrKey.decodeMed25519PublicKey(who);
  return { to: baseOf(who), number: new DataView(raw.buffer, raw.byteOffset + 32, 8).getBigUint64(0) };
}

/** A key hash as `qs-verify keygen` prints it. */
export function verifierKey(printed: string): PqKeyRef {
  const pk_hash = /^[0-9a-f]{64}$/i.test(printed.trim()) ? fromHex(printed.trim().toLowerCase()) : undefined;
  if (!pk_hash) throw new Error("the verifier's key is 64 hexadecimal characters");
  return { alg: 65, pk_hash };
}
