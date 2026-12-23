import { type QuantaSwitch, executableOf, transferArgs } from "@quantaswitch/sdk";
import { Asset, Operation, type xdr } from "@stellar/stellar-sdk";
import type { Horizon, HorizonAccount } from "./horizon.ts";
import { scan } from "./scan.ts";

const UNIT = 10_000_000n;
const BASE_RESERVE = UNIT / 2n;

/** Horizon's decimal string → stroops, without going through a float. */
export function toStroops(amount: string): bigint {
  const [whole = "0", frac = ""] = amount.split(".");
  return BigInt(whole) * UNIT + BigInt(frac.padEnd(7, "0").slice(0, 7));
}
export function fromStroops(n: bigint): string {
  return `${n / UNIT}.${(n % UNIT).toString().padStart(7, "0")}`;
}

export type Step =
  | { kind: "deploy_sac"; asset: string; token: string; text: string }
  | { kind: "transfer"; asset: string; token: string; amount: bigint; text: string }
  /** The owner has to do this first, or it can't be moved at all. */
  | { kind: "manual"; text: string };

export interface Plan {
  from: string;
  to: string;
  steps: Step[];
  /** What stays behind in the G-account, and why. */
  leftover: { xlm: string; reason: string };
}

export interface PlanFacts {
  account: HorizonAccount;
  offers: number;
  claimable: number;
  /** Per "CODE:ISSUER": is the SAC deployed, and does the issuer approve holders? */
  assets: Record<string, { sacDeployed: boolean; authRequired: boolean }>;
}

/** Pure: turns facts about a G-account into ordered steps. */
export function buildPlan(f: PlanFacts, to: string, passphrase: string, feeBuffer = UNIT): Plan {
  const a = f.account;
  const manual: Step[] = [];
  const steps: Step[] = [];
  const say = (text: string) => manual.push({ kind: "manual", text });
  if (f.offers > 0) say(`Cancel ${f.offers} open DEX offer(s). They lock balances.`);
  if (f.claimable > 0) say(`Claim ${f.claimable} claimable balance(s) first, or they stay tied to the Ed25519 key.`);
  if (Object.keys(a.data).length > 0) say(`${Object.keys(a.data).length} data entries can't move. Re-create them elsewhere if an app needs them.`);
  if (a.num_sponsoring > 0) say(`This account sponsors ${a.num_sponsoring} reserve(s). Revoke them to free that XLM.`);

  // Every token contract that has to be deployed costs a fee of its own.
  const deploys = Object.values(f.assets).filter((x) => !x.sacDeployed).length;
  let xlm: { amount: bigint; keep: bigint } | undefined;
  for (const b of a.balances) {
    const held = toStroops(b.balance) - toStroops(b.selling_liabilities ?? "0");
    if (b.asset_type === "liquidity_pool_shares") {
      if (held > 0n) say(`Withdraw from liquidity pool ${b.liquidity_pool_id}. Pool shares can't be transferred.`);
      continue;
    }
    if (b.asset_type === "native") {
      const entries = BigInt(2 + a.subentry_count + a.num_sponsoring - a.num_sponsored);
      const keep = entries * BASE_RESERVE + feeBuffer * BigInt(1 + deploys);
      xlm = { amount: held - keep, keep };
      continue;
    }
    if (held <= 0n) continue;
    const name = `${b.asset_code}:${b.asset_issuer}`;
    const token = new Asset(b.asset_code!, b.asset_issuer!).contractId(passphrase);
    const facts = f.assets[name];
    if (b.is_authorized === false) {
      say(`${name}: the issuer has frozen this balance. Ask them to authorize it.`);
      continue;
    }
    if (facts?.authRequired) say(`${name}: the issuer must authorize ${to} before it can hold this asset.`);
    if (!facts?.sacDeployed) steps.push({ kind: "deploy_sac", asset: name, token, text: `Deploy the token contract of ${name} (anyone may).` });
    steps.push({ kind: "transfer", asset: name, token, amount: held, text: `Move ${fromStroops(held)} ${b.asset_code} to ${to}.` });
  }
  // XLM goes last, because it pays the fees of every other step.
  if (xlm && xlm.amount > 0n)
    steps.push({ kind: "transfer", asset: "XLM", token: Asset.native().contractId(passphrase), amount: xlm.amount, text: `Move ${fromStroops(xlm.amount)} XLM to ${to}.` });

  return {
    from: a.id,
    to,
    steps: [...manual, ...steps],
    leftover: { xlm: fromStroops(xlm?.keep ?? 0n), reason: "the network's minimum balance plus a fee buffer" },
  };
}

export async function planMigration(from: string, to: string, o: { horizon: Horizon; qs: QuantaSwitch; accountWasm: string }): Promise<Plan> {
  const [account, target] = await Promise.all([o.horizon.account(from), scan(to, o)]);
  if (!account) throw new Error(`${from} doesn't exist on this network`);
  if (!target.quanta) throw new Error(`${to} is not a QuantaSwitch account, so moving funds there protects nothing`);
  if (target.quanta.phase === 0) throw new Error(`${to} is not armed yet. Commit its post-quantum key before moving funds in.`);
  const credit = account.balances.filter((b) => b.asset_code && b.asset_issuer);
  const [offers, claimable, assets] = await Promise.all([
    o.horizon.offers(from),
    o.horizon.claimable(from),
    Promise.all(
      credit.map(async (b) => {
        const [issuer, exe] = await Promise.all([
          o.horizon.account(b.asset_issuer!),
          executableOf(o.qs.server, new Asset(b.asset_code!, b.asset_issuer!).contractId(o.qs.passphrase)),
        ]);
        const facts = { sacDeployed: exe !== undefined, authRequired: issuer?.flags.auth_required ?? false };
        return [`${b.asset_code}:${b.asset_issuer}`, facts] as const;
      }),
    ),
  ]);
  return buildPlan({ account, offers, claimable, assets: Object.fromEntries(assets) }, to, o.qs.passphrase);
}

/**
 * Runs the automatic steps. `qs` must be paid by the G-account itself, whose
 * signature on the transaction is what authorizes each transfer.
 */
export async function executePlan(plan: Plan, qs: QuantaSwitch, onStep: (s: Step, hash: string) => void): Promise<void> {
  if (qs.submitter.address !== plan.from) throw new Error("the client must be paid by the account that is migrating");
  for (const s of plan.steps) {
    if (s.kind === "manual") continue;
    let func: xdr.HostFunction;
    if (s.kind === "deploy_sac") {
      const [code, issuer] = s.asset.split(":");
      const op = Operation.createStellarAssetContract({ asset: new Asset(code!, issuer) }).body;
      if (op.type !== "invokeHostFunction") throw new Error("unreachable");
      func = op.invokeHostFunctionOp.hostFunction;
      onStep(s, (await qs.submitter.submit({ func, auth: [] })).hash);
    } else {
      onStep(s, (await qs.invoke(s.token, "transfer", transferArgs(plan.from, plan.to, s.amount))).hash);
    }
  }
}
