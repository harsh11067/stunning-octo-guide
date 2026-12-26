/** Client for the Lifeboat: a way out for ordinary `G…` accounts. */
import { Address, Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { type CallOptions, type QuantaSwitch, type TxResult, specs, unwrap } from "./client.ts";
import { type ErrorNames, LIFEBOAT_ERRORS } from "./errors.ts";

export interface LifeboatPlan {
  /** A contract account with a post-quantum key. */
  haven: string;
  canaries: string[];
  crew: string[];
  crew_needed: number;
  /** Hundredths of a percent, at most 100. */
  reward_bps: number;
}
export interface Load {
  token: string;
  amount: bigint;
}
export interface Boat {
  plan: LifeboatPlan;
  tokens: string[];
  until: number;
}
export type LifeboatAlarm = { tag: "Calm" } | { tag: "CanaryTripped"; values: [string] } | { tag: "Distress" };

/** An allowance of everything. The account may hold more later on. */
export const EVERYTHING = (1n << 127n) - 1n;
/** Ledgers an allowance is made for: 170 days, within the network's limit of about 180. */
export const BOARDING_TERM = 170 * 17_280;

const BASE_RESERVE = 5_000_000n;
/** Left behind so that the owner can still pay a few fees. */
const POCKET_MONEY = 5_000_000n;

/** The XLM a `G…` account can give away, in stroops. It has to keep the rest. */
export function spendableLumens(a: xdr.AccountEntry): bigint {
  const v1 = a.ext.type === "v1" ? a.ext.v1 : undefined;
  const v2 = v1?.ext.type === "v2" ? v1.ext.v2 : undefined;
  const entries = 2n + BigInt(a.numSubEntries) + BigInt(v2?.numSponsoring ?? 0) - BigInt(v2?.numSponsored ?? 0);
  const free = a.balance - entries * BASE_RESERVE - (v1?.liabilities.selling ?? 0n);
  return free > 0n ? free : 0n;
}

export class Lifeboat {
  readonly qs: QuantaSwitch;
  readonly id: string;
  readonly #lumens: string;
  /** `lumens` is the address of XLM, whose reserve has to stay behind. */
  constructor(qs: QuantaSwitch, id: string, lumens: string) {
    this.qs = qs;
    this.id = id;
    this.#lumens = lumens;
  }
  readonly #names: ErrorNames = (code, contract) => (contract === undefined || contract === this.id ? LIFEBOAT_ERRORS.get(code) : undefined);

  async #view<T>(fn: string, args: object): Promise<T> {
    const v = await this.qs.read(this.id, fn, specs.lifeboat.funcArgsToScVals(fn, args), this.#names);
    return unwrap(specs.lifeboat.funcResToNative(fn, v)) as T;
  }
  #call(fn: string, args: object, signers: CallOptions["signers"] = {}): Promise<TxResult> {
    return this.qs.invoke(this.id, fn, specs.lifeboat.funcArgsToScVals(fn, args), { signers }, this.#names);
  }

  async boat(owner: string): Promise<Boat | undefined> {
    return (await this.#view<Boat | undefined | null>("boat", { owner })) ?? undefined;
  }
  alarm = (owner: string): Promise<LifeboatAlarm> => this.#view("alarm", { owner });

  /**
   * Makes, replaces or renews a plan. One signature of the owner covers it and
   * the allowances. If the owner also pays the fee, that is the transaction's.
   */
  async board(owner: string, plan: LifeboatPlan, o: { loads?: Load[]; until?: number; signer?: Keypair } = {}): Promise<TxResult> {
    const loads = o.loads ?? [{ token: this.#lumens, amount: EVERYTHING }];
    const until = o.until ?? (await this.qs.server.getLatestLedger()).sequence + BOARDING_TERM;
    return this.#call("board", { owner, plan, loads, until }, o.signer && { [owner]: o.signer });
  }
  leave(owner: string, signer?: Keypair): Promise<TxResult> {
    return this.#call("leave", { owner }, signer && { [owner]: signer });
  }
  distress(owner: string, crew: Keypair[]): Promise<TxResult> {
    return this.#call("distress", { owner, crew: crew.map((k) => k.publicKey()) }, Object.fromEntries(crew.map((k) => [k.publicKey(), k])));
  }
  /** Permissionless. */
  keepAlive(owner: string): Promise<TxResult> {
    return this.#call("keep_alive", { owner });
  }

  /** What can be carried over right now: no more than is there, allowed and not reserved. */
  async cargo(owner: string, tokens: string[]): Promise<Load[]> {
    const own = Address.fromString(owner).toScVal();
    const to = Address.fromString(this.id).toScVal();
    const loads = await Promise.all(
      [...new Set(tokens)].map(async (token): Promise<Load> => {
        const [held, allowed] = await Promise.all([
          token === this.#lumens && StrKey.isValidEd25519PublicKey(owner) ? this.#lumensOf(owner) : this.qs.read(token, "balance", [own]).then((v) => scValToNative(v) as bigint),
          this.qs.read(token, "allowance", [own, to]).then((v) => scValToNative(v) as bigint),
        ]);
        return { token, amount: held < allowed ? held : allowed };
      }),
    );
    return loads.filter((l) => l.amount > 0n);
  }
  async #lumensOf(owner: string): Promise<bigint> {
    const accountId = Keypair.fromPublicKey(owner).xdrAccountId();
    const { entries } = await this.qs.server.getLedgerEntries(xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })));
    const data = entries[0]?.val;
    if (data?.type !== "account") return 0n;
    const free = spendableLumens(data.account);
    return free > 2n * POCKET_MONEY ? free - POCKET_MONEY : free;
  }

  /** Permissionless once there is an alarm. `rescuer` earns what the owner offered. */
  evacuate(owner: string, loads: Load[], rescuer: string): Promise<TxResult> {
    return this.#call("evacuate", { owner, loads, rescuer });
  }
}
