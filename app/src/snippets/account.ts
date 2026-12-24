import { type ArmParams, PqKey, QuantaSwitch, signWith } from "@quantaswitch/sdk";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import d from "../../../deployments.json" with { type: "json" };

const XLM = 10_000_000n;
const payer = Keypair.random();
const qs = QuantaSwitch.withFeeAccount("https://soroban-testnet.stellar.org", Networks.TESTNET, payer);
await qs.server.fundAddress(payer.publicKey());

// Today's key, and the key for after Q-Day. Only its hash goes on chain.
const ed = Keypair.random();
const pq = PqKey.random();

const params: ArmParams = {
  pq: pq.ref,
  canaries: [d.canary_ed25519, d.canary_p256],
  allowances: [{ token: d.native_token, per_period: 100n * XLM, period_ledgers: 17_280 }],
  guardians: { members: [], threshold: 0, delay_ledgers: 51_840 },
  min_hybrid_ledgers: 1,
};
const salt = crypto.getRandomValues(new Uint8Array(32));
const init = { classical: ed.rawPublicKey(), genesis: { tag: "Armed" as const, values: [params] as [ArmParams] } };
const { account } = await qs.factory(d.factory).deploy(salt, init, pq);
await qs.transfer(d.native_token, payer.publicKey(), account.id, 500n * XLM, payer);

// Within the allowance the old key is enough. Above it, ML-DSA has to sign.
await qs.transfer(d.native_token, account.id, payer.publicKey(), 5n * XLM, signWith.classical(ed));
await qs.transfer(d.native_token, account.id, payer.publicKey(), 200n * XLM, signWith.pq(pq));

// The switch: both keys for at least one ledger, then ML-DSA alone.
await account.call("begin_migration", {}, signWith.hybrid(ed, pq));
await new Promise((next) => setTimeout(next, 7_000));
await account.call("finalize_migration", {}, signWith.hybrid(ed, pq));
console.log(account.id);
