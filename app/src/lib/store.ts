import { useSyncExternalStore } from "react";
import type { Live } from "./account.ts";
import { friendly } from "./errors.ts";
import { PasskeyError } from "./passkey.ts";
import type { Vault } from "./vault.ts";

export interface LogEntry {
  at: number;
  text: string;
  hash?: string;
  /** The contract refused it, and that was the point. */
  refused?: boolean;
}

/** Everything about the account that is public anyway. Kept unencrypted. */
export interface Meta {
  /** 0 Scan, 1 Genesis, 2 Arm, 3 Move, 4 in use. */
  stage: number;
  source?: { kind: "test" | "freighter"; address: string };
  /** On-chain commitment to the printed sheet. */
  root?: string;
  account?: string;
  /** A canary labelled SIMULATION, for rehearsing Q-Day. */
  rehearsal?: string;
  usedSession?: boolean;
  /** A lost account that guardians are asked to give to this browser's key. */
  recovering?: { account: string; code: string };
  log: LogEntry[];
}

export interface State {
  meta: Meta;
  vault?: Vault;
  live?: Live;
  /** The panel that started it, on pages where several can. */
  at?: string;
  /** What is running, in words. Only one action runs at a time. */
  busy?: string;
  error?: string;
  /** What was checked before the error, for whoever has to fix it. */
  report?: string[];
  /** Stops waiting for what is running. */
  cancel?: () => void;
}

const KEY = "quantaswitch.account";
const saved = localStorage.getItem(KEY);
const fresh: Meta = { stage: 0, log: [] };
const first: Meta = saved ? (JSON.parse(saved) as Meta) : fresh;
// A test account's key lives in memory until Genesis stores it. After a reload
// before that it's gone, so the ceremony starts over.
let state: State = { meta: first.stage < 2 && first.source?.kind === "test" && !localStorage.getItem("quantaswitch.vault") ? fresh : first };
const listeners = new Set<() => void>();

export const get = (): State => state;
export function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  if (patch.meta) localStorage.setItem(KEY, JSON.stringify(patch.meta));
  for (const l of listeners) l();
}
export const setMeta = (patch: Partial<Meta>): void => set({ meta: { ...state.meta, ...patch } });
export const log = (e: Omit<LogEntry, "at">): void => setMeta({ log: [{ ...e, at: Date.now() }, ...state.meta.log].slice(0, 200) });

export function reset(): void {
  localStorage.removeItem(KEY);
  state = { meta: fresh };
  for (const l of listeners) l();
}

export const useStore = (): State =>
  useSyncExternalStore((l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  }, get);

/** Runs one action, showing `label` meanwhile in the panel `at`. Resolves to whether it worked. */
export async function run(label: string, action: () => Promise<unknown>, at?: string): Promise<boolean> {
  if (state.busy) return false;
  set({ at, busy: label, error: undefined, report: undefined });
  try {
    await action();
    return true;
  } catch (e) {
    console.error(e);
    set({ error: friendly(e), report: e instanceof PasskeyError ? e.report : undefined });
    return false;
  } finally {
    set({ busy: undefined });
  }
}
export const step = (label: string): void => set({ busy: label });

/** For waiting on a person, who may change their mind. */
export async function cancellable<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const c = new AbortController();
  set({ cancel: () => c.abort() });
  try {
    return await action(c.signal);
  } finally {
    set({ cancel: undefined });
  }
}
