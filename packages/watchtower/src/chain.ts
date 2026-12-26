import { type QuantaSwitch, readAccounts, sendAndWait, toHex } from "@quantaswitch/sdk";
import { Address, Contract, type Keypair, Operation, SorobanDataBuilder, TransactionBuilder, type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Chain, ChainEvent } from "./types.ts";

const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXdr("base64");
const EXTEND_TO = 100 * 17_280;

export class RpcChain implements Chain {
  readonly #qs: QuantaSwitch;
  readonly #payer: Keypair;
  readonly #factory: string;
  readonly #factoryV2?: string;
  readonly #lifeboat?: string;
  constructor(qs: QuantaSwitch, payer: Keypair, factory: string, factoryV2?: string, lifeboat?: string) {
    this.#qs = qs;
    this.#payer = payer;
    this.#factory = factory;
    this.#factoryV2 = factoryV2;
    this.#lifeboat = lifeboat;
  }

  health() {
    return this.#qs.server.getHealth();
  }

  async events(from: number | string, limit: number) {
    const filters: rpc.Api.EventFilter[] = [
      { type: "contract", contractIds: [this.#factory], topics: [[symbol("factory"), symbol("account_created")]] },
      { type: "contract", topics: [[symbol("qs"), "*"]] },
      { type: "contract", topics: [[symbol("qs2"), "*"]] },
    ];
    if (this.#factoryV2) filters.push({ type: "contract", contractIds: [this.#factoryV2], topics: [[symbol("factory2"), symbol("account_created")]] });
    if (this.#lifeboat) filters.push({ type: "contract", contractIds: [this.#lifeboat], topics: [[symbol("lifeboat"), "*", "*"]] });
    const r = await this.#qs.server.getEvents(
      typeof from === "number" ? { filters, startLedger: from, limit } : { filters, cursor: from, limit },
    );
    const events = r.events.map((e): ChainEvent => {
      const [ns, kind, owner] = e.topic.map((t) => String(scValToNative(t)));
      const base = { tx: e.txHash, ledger: e.ledger };
      if (ns === "factory") return { kind: "account_created", account: (scValToNative(e.value) as string[])[0]!, ...base };
      if (ns === "factory2") return { kind: "vault_created", account: (scValToNative(e.value) as string[])[0]!, ...base };
      if (ns === "lifeboat") return { kind: kind!, account: owner!, data: e.value.toXdr("base64"), ...base };
      return { kind: kind!, account: String(e.contractId ?? ""), data: e.value.toXdr("base64"), ...base };
    });
    // A cursor starts with a 64-bit id whose upper half is the ledger.
    return { events, cursor: r.cursor, scannedTo: Number(BigInt(r.cursor.split("-")[0]!) >> 32n) };
  }

  accounts(ids: string[]) {
    return readAccounts(this.#qs.server, ids);
  }

  async tripped(canaries: string[]): Promise<Set<string>> {
    const states = await Promise.all(
      // A canary that can't be read is not evidence of a break.
      canaries.map((c) => this.#qs.canary(c).view<boolean>("is_tripped").catch(() => false)),
    );
    return new Set(canaries.filter((_, i) => states[i]));
  }

  async lifetimes(ids: string[]): Promise<Record<string, number>> {
    if (ids.length === 0) return {};
    const { entries, latestLedger } = await this.#qs.server.getLedgerEntries(...ids.map((id) => new Contract(id).getFootprint()));
    return Object.fromEntries(
      entries.flatMap((e) => {
        const until = e.liveUntilLedgerSeq ?? 0;
        return e.val.type === "contractData" && until >= latestLedger ? [[Address.fromScAddress(e.val.contractData.contract).toString(), until]] : [];
      }),
    );
  }

  async sync(account: string): Promise<string> {
    return (await this.#qs.account(account).syncCanaries()).hash;
  }

  async extendTtl(account: string): Promise<string> {
    const { server, passphrase } = this.#qs;
    const source = await server.getAccount(this.#payer.publicKey());
    const data = new SorobanDataBuilder().setReadOnly([new Contract(account).getFootprint()]).build();
    const raw = new TransactionBuilder(source, { fee: "100", networkPassphrase: passphrase })
      .setSorobanData(data)
      .addOperation(Operation.extendFootprintTtl({ extendTo: EXTEND_TO }))
      .setTimeout(120)
      .build();
    const tx = await server.prepareTransaction(raw);
    tx.sign(this.#payer);
    const res = await sendAndWait(server, tx);
    const hash = toHex(tx.hash());
    if (res.status !== "SUCCESS") throw new Error(`TTL extension ${hash} failed`);
    return hash;
  }
}
