import type { AccountState } from "@quantaswitch/sdk";

export type { AccountState };

export type ChainEvent =
  | { kind: "account_created" | "vault_created" | "boarded"; account: string; tx: string; ledger: number }
  | { kind: string; account: string; tx: string; ledger?: number; data?: string };

export interface Chain {
  health(): Promise<{ oldestLedger: number; latestLedger: number }>;
  /** Events from a ledger or a cursor. `scannedTo` is the last ledger covered. */
  events(from: number | string, limit: number): Promise<{ events: ChainEvent[]; cursor: string; scannedTo: number }>;
  accounts(ids: string[]): Promise<AccountState[]>;
  tripped(canaries: string[]): Promise<Set<string>>;
  /** The ledger until which each contract stays live. Those that are archived are left out. */
  lifetimes(ids: string[]): Promise<Record<string, number>>;
  /** Both return the transaction hash. Both are permissionless on chain. */
  sync(account: string): Promise<string>;
  extendTtl(account: string): Promise<string>;
}

export interface Alert {
  /** Stable identity, so an ongoing condition alerts once. */
  key: string;
  account?: string;
  severity: "warning" | "critical";
  text: string;
}
export type AlertSink = (a: Alert) => Promise<void>;

export interface Store {
  lastLedger(): number | undefined;
  setLastLedger(n: number): void;
  accounts(): string[];
  addAccount(id: string): void;
  /** v2 accounts. */
  vaults(): string[];
  addVault(id: string): void;
  /** Ordinary accounts that boarded the Lifeboat. */
  boats(): string[];
  addBoat(owner: string): void;
  audit(e: ChainEvent): void;
  queueAlert(a: Alert): void;
  pendingAlerts(): Alert[];
  markDelivered(key: string): void;
}
