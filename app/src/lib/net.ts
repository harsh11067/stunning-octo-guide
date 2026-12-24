/** Reading the network, and a throwaway payer. Nothing here needs an account. */
import { Horizon } from "@quantaswitch/radar/horizon";
import { type ScanResult, classicVerdict, decodeAddress, scan as scanAddress } from "@quantaswitch/radar/scan";
import { QuantaSwitch } from "@quantaswitch/sdk";
import { Keypair, rpc } from "@stellar/stellar-sdk";
import { HORIZON_URL, MAINNET_HORIZON_URL, PASSPHRASE, RPC_URL, d } from "./config.ts";

export const server = new rpc.Server(RPC_URL);
/** Reads need a source address, but nothing is ever signed with it. */
export const reader = QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, Keypair.random());
export const radar = { horizon: new Horizon(HORIZON_URL), qs: reader, accountWasm: d.wasm.account };

export const scan = (address: string): Promise<ScanResult> => scanAddress(address, radar);

/** G and M addresses only: this app has no contracts on Mainnet to compare with. */
export async function scanMainnet(address: string): Promise<ScanResult> {
  const a = decodeAddress(address);
  if (!("account" in a)) throw new Error("Contract addresses can only be looked up on Testnet.");
  const account = await new Horizon(MAINNET_HORIZON_URL).account(a.account);
  const base = { address, kind: a.kind, public_key: a.publicKey };
  if (!account) return { ...base, verdict: "NOT_FOUND", reasons: ["This account doesn't exist on Mainnet."] };
  return {
    ...base,
    ...classicVerdict(account),
    classic: {
      signers: account.signers,
      balances: account.balances.map((b) => ({ asset: b.asset_type === "native" ? "XLM" : b.asset_code ? `${b.asset_code}:${b.asset_issuer}` : `pool:${b.liquidity_pool_id}`, amount: b.balance })),
      last_active: account.last_modified_time,
    },
  };
}

const exists = (address: string) => server.getAccount(address).then(() => true, () => false);
/**
 * Makes sure a testnet account exists. Friendbot can report failure although its
 * payment lands moments later, so what counts is whether the account shows up.
 */
export async function fund(address: string): Promise<void> {
  if (await exists(address)) return;
  let reason: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    await server.fundAddress(address).catch((e: unknown) => (reason = e));
    for (let i = 0; i < 6; i++) {
      if (await exists(address)) return;
      await new Promise((r) => setTimeout(r, 1_500));
    }
  }
  console.error(reason);
  throw new Error("Friendbot, which hands out test XLM, isn't answering. Try again in a minute.");
}

let stranger: Promise<Keypair> | undefined;
/** A funded account that belongs to nobody. It lives until the page closes. */
export const visitor = (): Promise<Keypair> =>
  (stranger ??= (async () => {
    const k = Keypair.random();
    await fund(k.publicKey());
    return k;
  })().catch((e: unknown) => {
    stranger = undefined;
    throw e;
  }));
export async function visitorClient(): Promise<{ key: Keypair; qs: QuantaSwitch }> {
  const key = await visitor();
  return { key, qs: QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, key) };
}
