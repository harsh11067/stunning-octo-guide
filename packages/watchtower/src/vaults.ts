import { type Breaker, By, type Mandate, type Shield, type QuantaSwitch, ReleaseRegistry, RescueAccount, toHex } from "@quantaswitch/sdk";
import { Address, Contract, type Keypair, scValToNative } from "@stellar/stellar-sdk";
import type { VaultChain, VaultState } from "./sentinel.ts";

/** Reads v2 accounts over RPC, and acts as `helper` where the owner allows it. */
export class RpcVaults implements VaultChain {
  readonly #qs: QuantaSwitch;
  readonly #key: Keypair;
  readonly #extend: (account: string) => Promise<string>;
  /** Tokens to watch even when none of them is queued. */
  readonly #tokens: string[];
  constructor(qs: QuantaSwitch, key: Keypair, tokens: string[], extend: (account: string) => Promise<string>) {
    this.#qs = qs;
    this.#key = key;
    this.#tokens = tokens;
    this.#extend = extend;
  }
  get helper(): string {
    return this.#key.publicKey();
  }

  async now() {
    const l = await this.#qs.server.getLatestLedger();
    return { secs: BigInt(l.closeTime), ledger: l.sequence };
  }

  async vaults(ids: string[]): Promise<VaultState[]> {
    const read = await Promise.allSettled(ids.map((id) => this.#vault(id)));
    read.forEach((r, i) => r.status === "rejected" && console.error(`could not read ${ids[i]}:`, r.reason));
    return read.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  }

  /** What only version 3 has. Older accounts don't know these functions. */
  async #newer(a: RescueAccount, queued: string[]): Promise<Partial<VaultState>> {
    if (!(await a.code()).version.startsWith("3.")) return {};
    const [shield, breaker, ids, knows] = await Promise.all([
      a.view<Shield | undefined>("shield"),
      a.view<Breaker>("breaker"),
      a.view<number[]>("mandates"),
      Promise.all(queued.map((to) => a.knows(to))),
    ]);
    const mandates = await Promise.all(ids.map(async (n) => ({ id: n, m: await a.view<Mandate | undefined>("mandate", { id: n }) })));
    return {
      known: queued.filter((_, i) => knows[i]),
      knownOnly: shield?.known_only ?? false,
      breaker: breaker.until,
      mandates: mandates.flatMap(({ id, m }) => (m ? [{ id, used: m.used, keyHash: new Uint8Array(m.key_hash), tag: new Uint8Array(m.tag) }] : [])),
    };
  }

  async #vault(id: string): Promise<VaultState> {
    const a = new RescueAccount(this.#qs, id);
    type Raw = { new_pq: { pk_hash: Uint8Array }; ready: { secs: bigint; ledger: number } } | undefined;
    const [config, queue, pending, recovery, entry] = await Promise.all([
      a.config(),
      a.queue(),
      a.pending(),
      a.view<Raw>("recovery"),
      this.#qs.server.getLedgerEntries(new Contract(id).getFootprint()),
    ]);
    const tokens = [...new Set([...this.#tokens, ...queue.map((q) => q.token)])];
    const balance = async (t: string) => scValToNative(await this.#qs.read(t, "balance", [Address.fromString(id).toScVal()])) as bigint;
    const amounts = await Promise.all(tokens.map(balance));
    let release: VaultState["release"];
    if (config.code.tag === "Following" && config.registry) {
      const registry = new ReleaseRegistry(this.#qs, config.registry);
      const next = await registry.scheduled(config.code.values[0]);
      if (next) release = { next, approvals: await registry.approvals(next.id, config.release_policy.auditors) };
    }
    return {
      ...(await this.#newer(a, [...new Set(queue.map((q) => q.to))])),
      id,
      config,
      queue,
      pending,
      recovery: recovery && { newPkHash: toHex(recovery.new_pq.pk_hash), ready: recovery.ready },
      balances: Object.fromEntries(tokens.map((t, i) => [t, amounts[i]!])),
      release,
      liveUntil: entry.entries[0]?.liveUntilLedgerSeq ?? 0,
    };
  }

  async #asHelper(account: string, fn: string, args: object): Promise<string> {
    const a = new RescueAccount(this.#qs, account);
    return (await a.outside(fn, { by: By.helper(this.helper), ...args }, { [this.helper]: this.#key })).hash;
  }
  freeze(account: string) {
    return this.#asHelper(account, "freeze", {});
  }
  sweep(account: string, tokens: string[]) {
    return this.#asHelper(account, "sweep_to_haven", { tokens });
  }
  async pin(account: string) {
    return (await new RescueAccount(this.#qs, account).pinIfPolicyViolated()).hash;
  }
  async trap(account: string, mandate: number, secret: Uint8Array) {
    return (await new RescueAccount(this.#qs, account).tripWire(mandate, secret)).hash;
  }
  extendTtl(account: string) {
    return this.#extend(account);
  }
}
