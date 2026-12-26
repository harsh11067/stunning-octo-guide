import { DatabaseSync } from "node:sqlite";
import type { Alert, ChainEvent, Store } from "./types.ts";

export class SqliteStore implements Store {
  readonly #db: DatabaseSync;
  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS boats (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS audit (
        account TEXT NOT NULL, kind TEXT NOT NULL, tx TEXT NOT NULL, ledger INTEGER, data TEXT NOT NULL DEFAULT '',
        at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (tx, account, kind, data));
      CREATE TABLE IF NOT EXISTS alerts (
        key TEXT PRIMARY KEY, body TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0,
        at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
  }
  lastLedger() {
    const r = this.#db.prepare("SELECT value FROM meta WHERE key = 'last_ledger'").get() as { value: string } | undefined;
    return r && Number(r.value);
  }
  setLastLedger(n: number) {
    this.#db.prepare("INSERT INTO meta VALUES ('last_ledger', ?) ON CONFLICT DO UPDATE SET value = excluded.value").run(`${n}`);
  }
  accounts() {
    return (this.#db.prepare("SELECT id FROM accounts").all() as { id: string }[]).map((r) => r.id);
  }
  addAccount(id: string) {
    this.#db.prepare("INSERT OR IGNORE INTO accounts VALUES (?)").run(id);
  }
  vaults() {
    return (this.#db.prepare("SELECT id FROM vaults").all() as { id: string }[]).map((r) => r.id);
  }
  addVault(id: string) {
    this.#db.prepare("INSERT OR IGNORE INTO vaults VALUES (?)").run(id);
  }
  boats() {
    return (this.#db.prepare("SELECT id FROM boats").all() as { id: string }[]).map((r) => r.id);
  }
  addBoat(owner: string) {
    this.#db.prepare("INSERT OR IGNORE INTO boats VALUES (?)").run(owner);
  }
  audit(e: ChainEvent) {
    const data = "data" in e ? (e.data ?? "") : "";
    this.#db
      .prepare("INSERT OR IGNORE INTO audit (account, kind, tx, ledger, data) VALUES (?, ?, ?, ?, ?)")
      .run(e.account, e.kind, e.tx, e.ledger ?? null, data);
  }
  queueAlert(a: Alert) {
    this.#db.prepare("INSERT OR IGNORE INTO alerts (key, body) VALUES (?, ?)").run(a.key, JSON.stringify(a));
  }
  pendingAlerts() {
    const rows = this.#db.prepare("SELECT body FROM alerts WHERE delivered = 0 ORDER BY at").all() as { body: string }[];
    return rows.map((r) => JSON.parse(r.body) as Alert);
  }
  markDelivered(key: string) {
    this.#db.prepare("UPDATE alerts SET delivered = 1 WHERE key = ?").run(key);
  }
}
