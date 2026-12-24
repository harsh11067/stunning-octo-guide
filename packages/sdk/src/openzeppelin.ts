/**
 * Post-quantum signers and canary protection for OpenZeppelin smart accounts
 * (`stellar-accounts` 0.8). The account itself stays OpenZeppelin's code.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { Address, type Keypair, xdr } from "@stellar/stellar-sdk";
import { concat, toHex, utf8 } from "./bytes.ts";
import { type ForeignSigner, specs } from "./client.ts";
import type { PqKey } from "./keys.ts";

/** FIPS 204 context. It must equal the verifier contract's constant. */
export const OZ_CONTEXT = utf8("quantaswitch-oz-v1");

/** One signer of an OpenZeppelin account: a verifier contract and a key. */
export interface OzSigner {
  verifier: string;
  keyData: Uint8Array;
  sign(digest: Uint8Array): Uint8Array;
}
export const ozMlDsa = (verifier: string, key: PqKey): OzSigner => ({
  verifier,
  keyData: key.ref.pk_hash,
  sign(digest) {
    const { pk, sig } = key.sign(digest, OZ_CONTEXT);
    return concat(pk, sig);
  },
});
export const ozEd25519 = (verifier: string, key: Keypair): OzSigner => ({
  verifier,
  keyData: key.rawPublicKey(),
  sign: (digest) => key.sign(digest),
});

const { ScVal } = xdr;
const field = (key: string, val: xdr.ScVal) => new xdr.ScMapEntry({ key: ScVal.scvSymbol(key), val });

/** `Signer::External(verifier, key_data)` */
export const ozSignerScVal = (s: OzSigner): xdr.ScVal =>
  ScVal.scvVec([ScVal.scvSymbol("External"), Address.fromString(s.verifier).toScVal(), ScVal.scvBytes(s.keyData)]);

/**
 * Signs an authorization payload for `account`. `ruleIds` names the context
 * rule to use for each authorized call, in order.
 */
export const ozSign =
  (account: string, ruleIds: number[], signers: OzSigner[]): ForeignSigner =>
  (payload) => {
    const rules = ScVal.scvVec(ruleIds.map((n) => ScVal.scvU32(n)));
    const preimage = ScVal.scvMap([
      field("account", Address.fromString(account).toScVal()),
      field("context_rule_ids", rules),
      field("signature_payload", ScVal.scvBytes(payload)),
    ]);
    const digest = sha256(preimage.toXdr());
    const entries = signers.map((s) => ({ key: ozSignerScVal(s), val: ScVal.scvBytes(s.sign(digest)) }));
    // The host wants map keys sorted: by verifier contract, then by key data.
    const order = (s: OzSigner) => toHex(concat(Address.fromString(s.verifier).toBuffer(), s.keyData));
    const sorted = entries.map((e, i) => ({ e, o: order(signers[i]!) })).sort((a, b) => (a.o < b.o ? -1 : 1));
    return ScVal.scvMap([
      field("context_rule_ids", rules),
      field("signers", ScVal.scvMap(sorted.map(({ e }) => new xdr.ScMapEntry(e)))),
    ]);
  };

export interface CanaryPolicyParams {
  canaries: string[];
  /** Verifiers whose signatures survive a quantum computer. */
  pq_verifiers: string[];
  /** Signers needed while every canary is alive. */
  threshold: number;
  /** Post-quantum signers needed after a trip. */
  pq_threshold: number;
}
/** The install parameter for `add_policy`, or for a constructor's policy map. */
export const canaryPolicyParams = (p: CanaryPolicyParams): xdr.ScVal =>
  specs.policy.nativeToScVal(p, specs.policy.getFunc("install").inputs[0]!.type);
