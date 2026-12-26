import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { Address, Keypair, hash } from "@stellar/stellar-sdk";
import { concat, utf8 } from "./bytes.ts";
import type { WotsKey, WotsSignature } from "./wots.ts";

/** FIPS 204 context strings. They must equal the contract's constants. */
export const AUTH_CONTEXT = utf8("quantaswitch-v1");
export const POP_CONTEXT = utf8("quantaswitch-pop-v1");

/** Numeric values match the contract's `PqAlg`. */
export type PqAlg = 44 | 65 | 87;
const SCHEMES = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;

export interface PqKeyRef {
  alg: PqAlg;
  pk_hash: Uint8Array;
}
export interface PqSignature {
  pk: Uint8Array;
  sig: Uint8Array;
}

export class PqKey {
  readonly alg: PqAlg;
  readonly publicKey: Uint8Array;
  readonly #secretKey: Uint8Array;

  private constructor(alg: PqAlg, seed: Uint8Array) {
    const k = SCHEMES[alg].keygen(seed);
    this.alg = alg;
    this.publicKey = k.publicKey;
    this.#secretKey = k.secretKey;
  }

  /** The 32-byte seed recreates the whole key pair. Keep it secret. */
  static fromSeed(seed: Uint8Array, alg: PqAlg = 65): PqKey {
    if (seed.length !== 32) throw new Error("an ML-DSA seed must be 32 bytes");
    return new PqKey(alg, seed);
  }

  static random(alg: PqAlg = 65): PqKey {
    return new PqKey(alg, crypto.getRandomValues(new Uint8Array(32)));
  }

  /** Derives the key from a passkey's PRF output (WebAuthn `prf` extension). */
  static fromPasskeyPrf(prfOutput: Uint8Array, alg: PqAlg = 65): PqKey {
    if (prfOutput.length < 32) throw new Error("PRF output is too short");
    const info = utf8(`ml-dsa-${alg}/v1`);
    return new PqKey(alg, hkdf(sha256, prfOutput, utf8("quantaswitch"), info, 32));
  }

  /** The on-chain commitment. */
  get ref(): PqKeyRef {
    return { alg: this.alg, pk_hash: sha256(this.publicKey) };
  }

  sign(msg: Uint8Array, context: Uint8Array): PqSignature {
    const sig = SCHEMES[this.alg].sign(msg, this.#secretKey, { context });
    return { pk: this.publicKey, sig };
  }

  /** Proves to `account` that this key's secret exists and is ours. */
  proveFor(account: string, networkPassphrase: string): PqSignature {
    return this.sign(popMessage(account, networkPassphrase, this.ref), POP_CONTEXT);
  }
}

/** `"QS-POP/v1" ‖ network_id ‖ xdr(account) ‖ be32(alg) ‖ pk_hash` */
export function popMessage(account: string, networkPassphrase: string, key: PqKeyRef): Uint8Array {
  return concat(
    utf8("QS-POP/v1"),
    hash(utf8(networkPassphrase)),
    Address.fromString(account).toScVal().toXdr(),
    Uint8Array.of(0, 0, 0, key.alg),
    key.pk_hash,
  );
}

type SessionSignature =
  | { tag: "Ed25519"; values: [Uint8Array] }
  | { tag: "MlDsa"; values: [PqSignature] };

/** The contract's `QuantaSig`, in the shape `contract.Spec` encodes. */
export type QuantaSig =
  | { tag: "Classical"; values: [Uint8Array] }
  | { tag: "Pq"; values: [PqSignature] }
  | { tag: "Hybrid"; values: [Uint8Array, PqSignature] }
  | { tag: "Session"; values: [number, SessionSignature] }
  | { tag: "BreakGlass"; values: [WotsSignature] }
  // Version 3 of the account only.
  | { tag: "Mandate"; values: [number, { tag: "Ed25519"; values: [Uint8Array] } | { tag: "MlDsa"; values: [PqKeyRef] }, SessionSignature] }
  | { tag: "Witnessed"; values: [QuantaSig[], { flags: number; sig: PqSignature }] };

/** Signs a 32-byte Soroban authorization payload. */
export type Signer = (payload: Uint8Array) => QuantaSig | Promise<QuantaSig>;

export const signWith = {
  classical:
    (key: Keypair): Signer =>
    (m) => ({ tag: "Classical", values: [key.sign(m)] }),
  pq:
    (key: PqKey): Signer =>
    (m) => ({ tag: "Pq", values: [key.sign(m, AUTH_CONTEXT)] }),
  hybrid:
    (ed: Keypair, pq: PqKey): Signer =>
    (m) => ({ tag: "Hybrid", values: [ed.sign(m), pq.sign(m, AUTH_CONTEXT)] }),
  session:
    (id: number, key: Keypair | PqKey): Signer =>
    (m) => ({
      tag: "Session",
      values: [
        id,
        key instanceof PqKey
          ? { tag: "MlDsa", values: [key.sign(m, AUTH_CONTEXT)] }
          : { tag: "Ed25519", values: [key.sign(m)] },
      ],
    }),
  breakGlass:
    (key: WotsKey): Signer =>
    (m) => ({ tag: "BreakGlass", values: [key.sign(m)] }),
};
