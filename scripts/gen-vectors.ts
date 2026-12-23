/** Writes vectors/interop.json. `cargo test` checks it against RustCrypto and the Soroban host. */
import { writeFileSync } from "node:fs";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { Keypair, StrKey, hash } from "@stellar/stellar-sdk";
import { AUTH_CONTEXT, POP_CONTEXT, PqKey, type QuantaSig, WotsKey, popMessage, specs, toHex, utf8 } from "../packages/sdk/src/index.ts";
import { DEMO_STRING, NUMS_DST, NUMS_MESSAGE, numsPoint } from "./nums.ts";

const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const passphrase = "QuantaSwitch test vectors";
const account = StrKey.encodeContract(fill(9));
const payload = fill(0x5a);
const schemes = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 };

const mldsa = ([44, 65, 87] as const).map((alg) => {
  const { publicKey, secretKey } = schemes[alg].keygen(fill(alg));
  const sign = (m: Uint8Array, context: Uint8Array) => toHex(schemes[alg].sign(m, secretKey, { context, extraEntropy: false }));
  const pop = popMessage(account, passphrase, PqKey.fromSeed(fill(alg), alg).ref);
  return {
    alg,
    seed: toHex(fill(alg)),
    public_key: toHex(publicKey),
    payload: toHex(payload),
    signature: sign(payload, AUTH_CONTEXT),
    pop_message: toHex(pop),
    pop_signature: sign(pop, POP_CONTEXT),
  };
});

const wots = [fill(0), fill(0xff), Uint8Array.from({ length: 32 }, (_, i) => i * 7)].map((message, i) => {
  const key = WotsKey.fromSeed(fill(i + 1));
  return { seed: toHex(fill(i + 1)), root_id: toHex(key.rootId), root: toHex(key.root), message: toHex(message), chains: toHex(key.sign(message).chains) };
});

const type = specs.account.getFunc("__check_auth").inputs[1]!.type;
const pq = { pk: fill(1, 5), sig: fill(2, 6) };
const signatures: Record<string, QuantaSig> = {
  Classical: { tag: "Classical", values: [fill(3, 64)] },
  Pq: { tag: "Pq", values: [pq] },
  Hybrid: { tag: "Hybrid", values: [fill(3, 64), pq] },
  SessionEd25519: { tag: "Session", values: [7, { tag: "Ed25519", values: [fill(4, 64)] }] },
  SessionMlDsa: { tag: "Session", values: [8, { tag: "MlDsa", values: [pq] }] },
  BreakGlass: { tag: "BreakGlass", values: [{ root_id: fill(5, 16), chains: fill(6, 2144) }] },
};
const scval = Object.fromEntries(Object.entries(signatures).map(([k, v]) => [k, toHex(specs.account.nativeToScVal(v, type).toXdr())]));

const out = {
  network_id: toHex(hash(utf8(passphrase))),
  account,
  mldsa,
  wots,
  scval,
  nums: { message: NUMS_MESSAGE, dst: NUMS_DST, point: toHex(numsPoint()) },
  demo: { message: DEMO_STRING, public_key: toHex(Keypair.fromRawEd25519Seed(hash(utf8(DEMO_STRING))).rawPublicKey()) },
};
writeFileSync(new URL("../vectors/interop.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
