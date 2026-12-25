import { By, type QuantaSwitch, ReleaseRegistry, RescueAccount, toHex } from "@quantaswitch/sdk";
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
  extendTtl(account: string) {
    return this.#extend(account);
  }
}
