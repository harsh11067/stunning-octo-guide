import {
  CANARY_ERRORS,
  NUMS_DST,
  NUMS_MESSAGE,
  P256_DST,
  P256_MESSAGE,
  demoKey,
  demoP256,
  deploySimulationCanary,
  invocation,
  landRefusal,
  numsPoint,
  p256Point,
  specs,
  toHex,
} from "@quantaswitch/sdk";
import { PASSPHRASE, XLM, d } from "./config.ts";
import { reader, server, visitorClient } from "./net.ts";
import { step } from "./store.ts";

export type Curve = "Ed25519" | "P-256";
/** The two canaries nobody holds a key to, and the recipe for their keys. */
export const REAL = {
  "Ed25519": { id: d.canary_ed25519, message: NUMS_MESSAGE, dst: NUMS_DST, rfc: "edwards25519_XMD:SHA-512_ELL2_RO_", point: () => toHex(numsPoint()) },
  "P-256": { id: d.canary_p256, message: P256_MESSAGE, dst: P256_DST, rfc: "P256_XMD:SHA-256_SSWU_RO_", point: () => toHex(p256Point()) },
} as const;

export interface CanaryState {
  bounty: bigint;
  /** Hex. */
  target: string;
  message: string;
  tripped?: { ledger: number; claimant: string };
}
export async function readCanary(id: string): Promise<CanaryState> {
  const c = reader.canary(id);
  const [info, status] = await Promise.all([
    c.view<{ target_pk: Uint8Array; nums_msg: Uint8Array; bounty: bigint }>("info"),
    c.view<{ tag: "Alive" } | { tag: "Tripped"; values: [number, string] }>("status"),
  ]);
  return {
    bounty: info.bounty,
    target: toHex(info.target_pk),
    message: new TextDecoder().decode(info.nums_msg),
    tripped: status.tag === "Tripped" ? { ledger: status.values[0], claimant: status.values[1] } : undefined,
  };
}

/** Lands an attempt to trip a real canary with a made-up signature. */
export async function forgeCanary(curve: Curve): Promise<{ hash: string; refusal: string }> {
  const { key } = await visitorClient();
  const { id } = REAL[curve];
  step("Sending a made-up signature");
  const sig = crypto.getRandomValues(new Uint8Array(64));
  // P-256 numbers have to be below the curve's order, or the host stops earlier.
  sig[0]! &= 0x7f;
  sig[32]! &= 0x3f;
  const call = { func: invocation(id, "trip", specs.canary.funcArgsToScVals("trip", { claimant: key.publicKey(), sig })), auth: [] };
  const r = await landRefusal(server, PASSPHRASE, key, call, { touches: [id], names: CANARY_ERRORS });
  return { hash: r.hash, refusal: r.error };
}

/** Anyone can make breaking a curve worth more. */
export async function addToBounty(curve: Curve, amount: bigint): Promise<string> {
  const { key, qs } = await visitorClient();
  return (await qs.canary(REAL[curve].id).fund(key.publicKey(), amount, key)).hash;
}

export interface Drill {
  id: string;
  steps: { text: string; hash: string }[];
}
/** Builds a canary whose key is public, fills it and trips it. */
export async function drill(curve: Curve, onStep: (d: Drill) => void): Promise<void> {
  const { key, qs } = await visitorClient();
  const me = key.publicKey();
  step("Building a canary with a public key");
  const { canary, tx } = await deploySimulationCanary(qs, d.wasm.canary, d.native_token, curve === "P-256" ? demoP256.publicKey() : undefined);
  const out: Drill = { id: canary.id, steps: [] };
  const add = (text: string, hash: string) => {
    out.steps.push({ text, hash });
    onStep({ ...out, steps: [...out.steps] });
  };
  add(`A simulation canary for ${curve} is on testnet`, tx.hash);
  step("Filling its bounty");
  add("5 test XLM locked inside", (await canary.fund(me, 5n * XLM, key)).hash);
  step("Signing with its public key");
  const msg = await canary.messageFor(me);
  add("Tripped for good, and the bounty was paid", (await canary.trip(me, curve === "P-256" ? demoP256.sign(msg) : demoKey().sign(msg))).hash);
}
