import { PqKey, QuantaSwitch, canaryPolicyParams, createContract, fromHex, ozEd25519, ozMlDsa, ozSign, ozSignerScVal } from "@quantaswitch/sdk";
import { Address, Keypair, Networks, scValToNative, xdr } from "@stellar/stellar-sdk";
import d from "../../../deployments.json" with { type: "json" };

const XLM = 10_000_000n;
const payer = Keypair.random();
const qs = QuantaSwitch.withFeeAccount("https://soroban-testnet.stellar.org", Networks.TESTNET, payer);
await qs.server.fundAddress(payer.publicKey());

// Two signers of an ordinary OpenZeppelin account. One survives Q-Day.
const ed = ozEd25519(d.oz_ed25519_verifier, Keypair.random());
const pq = ozMlDsa(d.mldsa_verifier, PqKey.random());

// Any one of them may sign, until a canary trips. Then only ML-DSA counts.
const policy = canaryPolicyParams({
  canaries: [d.canary_ed25519, d.canary_p256],
  pq_verifiers: [d.mldsa_verifier],
  threshold: 1,
  pq_threshold: 1,
});
const created = await createContract(qs, fromHex(d.wasm.oz_account), [
  xdr.ScVal.scvVec([ed, pq].map(ozSignerScVal)),
  xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: Address.fromString(d.canary_policy).toScVal(), val: policy })]),
]);
const account: string = scValToNative(created.value!);
await qs.transfer(d.native_token, payer.publicKey(), account, 100n * XLM, payer);

// Rule 0 is the account's only rule, and the policy guards it.
await qs.transfer(d.native_token, account, payer.publicKey(), 5n * XLM, ozSign(account, [0], [pq]));
console.log(account);
