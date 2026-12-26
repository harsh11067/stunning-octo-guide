/** Dormancy plans in the browser: write one, sign it, and open one that somebody left you. */
import { DAY_SECONDS, type DormancyPlan, QuantaSwitch, dormancyPlan, readDormancyAccount } from "@quantaswitch/sdk";
import { Keypair, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { signWithWallet } from "./account.ts";
import { HORIZON_URL, PASSPHRASE, RPC_URL, XLM, d } from "./config.ts";
import { fund, server, visitorClient } from "./net.ts";
import { step } from "./store.ts";

/** Silence the rehearsal waits for, in seconds. */
export const REHEARSAL = 45;

export async function write(from: string, to: string, days: number): Promise<DormancyPlan> {
  const [account, heir] = await Promise.all([readDormancyAccount(HORIZON_URL, from), readDormancyAccount(HORIZON_URL, to)]);
  if (!account) throw new Error("There is no such account on Testnet.");
  if (!heir) throw new Error("The receiving account doesn't exist on Testnet yet. It must, or the plan can't pay it.");
  return dormancyPlan(account, days, to, PASSPHRASE);
}
export const sign = async (plan: DormancyPlan): Promise<string> => (await signWithWallet(plan.tx.source, plan.tx)).toXdr();

/** A throwaway owner who falls silent, and the plan they leave to a new account. */
export async function rehearse(): Promise<string> {
  const { key: friend } = await visitorClient();
  const [owner, heir] = [Keypair.random(), Keypair.random()];
  step("Making an owner and an heir");
  await Promise.all([fund(owner.publicKey()), fund(heir.publicKey())]);
  // An account that never sent anything counts as silent forever.
  step("The owner's last sign of life");
  // They pay the fee themselves: approving what someone else sends is no activity.
  const qs = QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, owner);
  await qs.transfer(d.native_token, owner.publicKey(), friend.publicKey(), XLM, owner);
  // Horizon is a few seconds behind the network.
  for (let i = 0; i < 20 && !(await readDormancyAccount(HORIZON_URL, owner.publicKey()))?.lastActive; i++) await new Promise((r) => setTimeout(r, 1_000));
  const plan = await write(owner.publicKey(), heir.publicKey(), REHEARSAL / DAY_SECONDS);
  plan.tx.sign(owner);
  return plan.tx.toXdr();
}

export interface Will {
  tx: Transaction;
  from: string;
  to: string;
  /** Seconds of silence it asks for. */
  silence: number;
  moves: { asset: string; amount: string }[];
  /** `void`: the owner has used the account since signing. */
  state: "waiting" | "ready" | "void" | "gone";
  /** When it becomes valid if the owner stays silent (browser time, ms). */
  opens?: number;
}

/** Reads a plan, and refuses anything that does more than one would. */
export async function open(text: string): Promise<Will> {
  let tx: unknown;
  try {
    tx = TransactionBuilder.fromXdr(text.trim(), PASSPHRASE);
  } catch {
    throw new Error("That isn't a plan. It should be one long piece of text with no spaces.");
  }
  if (!(tx instanceof Transaction) || !tx.minAccountSequenceAge) throw new Error("That is a transaction, but not one that waits for silence.");
  const moves: Will["moves"] = [];
  const heirs = new Set<string>();
  for (const op of tx.operations) {
    if (op.type !== "payment" || (op.source && op.source !== tx.source)) throw new Error("This does more than move money, so it isn't opened here.");
    heirs.add(op.destination);
    moves.push({ asset: op.asset.isNative() ? "XLM" : op.asset.getCode(), amount: op.amount });
  }
  if (heirs.size !== 1) throw new Error("This pays more than one account, so it isn't opened here.");
  const base = { tx, from: tx.source, to: [...heirs][0]!, silence: Number(tx.minAccountSequenceAge), moves };
  const [account, latest] = await Promise.all([readDormancyAccount(HORIZON_URL, tx.source), server.getLatestLedger()]);
  if (!account) return { ...base, state: "gone" };
  if (BigInt(account.sequence) + 1n !== BigInt(tx.sequence)) return { ...base, state: "void" };
  // The network measures from the last time the account used a sequence number.
  const left = (account.lastActive ?? 0) + base.silence - Number(latest.closeTime);
  return { ...base, state: left > 0 ? "waiting" : "ready", opens: Date.now() + left * 1_000 };
}

const REFUSED: Record<string, string> = {
  txBadMinSeqAgeOrGap: "Stellar refused it: the owner hasn't been silent for long enough.",
  txBadSeq: "Stellar refused it: the owner has used the account since signing, so this plan is void.",
  txBadAuth: "Stellar refused it: the owner never signed this.",
};
/** Hands the plan to the network. Anyone may do it, and nobody can change it. */
export async function submit(will: Will): Promise<string> {
  const sent = await server.sendTransaction(will.tx);
  if (sent.status === "ERROR") {
    const why = sent.errorResult?.result.type ?? "unknown";
    throw new Error(REFUSED[why] ?? `Stellar refused it (${why}).`);
  }
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error("It was sent but failed. The receiving account may lack a trustline for one of the assets.");
  return sent.hash;
}
