/** Writes vectors/interop.json. `cargo test` checks it against RustCrypto and the Soroban host. */
import { writeFileSync } from "node:fs";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { Keypair, StrKey, hash } from "@stellar/stellar-sdk";
import { AUTH_CONTEXT, By, DEMO_STRING, NUMS_DST, NUMS_MESSAGE, OZ_CONTEXT, P256_DST, P256_MESSAGE, demoKey, demoP256, envelopeMessage, guardianCommitment, numsPoint, p256Point, POP_CONTEXT, popMessage, PqKey, RESCUE_CONTEXT, specs, toHex, type QuantaSig, utf8, WotsKey } from "../packages/sdk/src/index.ts";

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
    oz_signature: sign(payload, OZ_CONTEXT),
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

/** What a v2 account signs, stores and is told. */
const rescue = {
  envelopes: ([[0, 0n], [1, 1_800_000_060n], [0xffffffff, 2n ** 64n - 1n]] as const).map(([epoch, expiresAt]) => {
    const message = envelopeMessage(payload, epoch, expiresAt);
    return {
      epoch,
      expires_at: `${expiresAt}`,
      message: toHex(message),
      signature: toHex(schemes[65].sign(message, schemes[65].keygen(fill(65)).secretKey, { context: RESCUE_CONTEXT, extraEntropy: false })),
      scval: toHex(
        specs.rescue
          .nativeToScVal({ epoch, expires_at: expiresAt, inner: signatures.Hybrid }, specs.rescue.getFunc("__check_auth").inputs[1]!.type)
          .toXdr(),
      ),
    };
  }),
  guardians: [account, StrKey.encodeEd25519PublicKey(fill(8))].map((guardian, i) => ({ guardian, salt: toHex(fill(i)), commitment: toHex(guardianCommitment({ guardian, salt: fill(i) })) })),
  by: Object.fromEntries(
    Object.entries({ classical: By.classical, owner: By.owner, anyone: By.anyone, helper: By.helper(account), guardians: By.guardians([{ guardian: account, salt: fill(1) }]) }).map(([k, by]) => [
      k,
      toHex(specs.rescue.funcArgsToScVals("freeze", { by })[0]!.toXdr()),
    ]),
  ),
};

const out = {
  network_id: toHex(hash(utf8(passphrase))),
  account,
  mldsa,
  wots,
  scval,
  rescue,
  nums: { message: NUMS_MESSAGE, dst: NUMS_DST, point: toHex(numsPoint()) },
  nums_p256: { message: P256_MESSAGE, dst: P256_DST, point: toHex(p256Point()) },
  demo: { message: DEMO_STRING, public_key: toHex(demoKey().rawPublicKey()), p256_public_key: toHex(demoP256.publicKey()), p256_signature: toHex(demoP256.sign(payload)) },
};
writeFileSync(new URL("../vectors/interop.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
