/** The drill of the Release Guard: what the registry says, and what the files here say. */
import { type ReleaseMeta, type ReleasePolicy, ReleaseRegistry, RescueAccount, type ScheduledRelease, toHex } from "@quantaswitch/sdk";
import proof from "../../../proof.json";
import darGood from "../../../releases/3.0.0/dar.json?raw";
import diffGood from "../../../releases/3.0.0/interface.diff?raw";
import darEvil from "../../../releases/3.1.0-drill/dar.json?raw";
import diffEvil from "../../../releases/3.1.0-drill/interface.diff?raw";
import { reader } from "./net.ts";

export const VERSIONS = ["3.0.0", "3.1.0-drill"] as const;
export type Version = (typeof VERSIONS)[number];

interface Report {
  decisions: number;
  allowedByOld: number;
  denyToAllow: string[];
  allowToDeny: string[];
}
const FILES: Record<Version, { dar: string; diff: string }> = {
  "3.0.0": { dar: darGood, diff: diffGood },
  "3.1.0-drill": { dar: darEvil, diff: diffEvil },
};
export const report = (v: Version): Report => JSON.parse(FILES[v].dar) as Report;
export const diff = (v: Version): string => FILES[v].diff;

const { contracts, rows } = proof.v2;
export { contracts };
/** The transaction behind a step of the drill. */
export const txOf = (id: string): string => rows.find((r) => r.id === id)!.tx!;

export interface OnChain {
  meta: ReleaseMeta;
  /** The release as an account judged it while it was scheduled. */
  asScheduled: ScheduledRelease;
  approvals: number;
}
export interface Drill {
  /** What A, B and C run right now. */
  running: [string, string, string];
  policy: ReleasePolicy;
  daySecs: bigint;
  releases: Record<Version, OnChain>;
}

export async function readDrill(): Promise<Drill> {
  const registry = new ReleaseRegistry(reader, contracts.release_registry_DRILL);
  const [a, b, c] = [contracts.follower_A, contracts.follower_B_strict, contracts.pinned_C].map((id) => new RescueAccount(reader, id)) as [RescueAccount, RescueAccount, RescueAccount];
  const [config, count, ...codes] = await Promise.all([b.config(), registry.count(), a.code(), b.code(), c.code()]);
  const all = await Promise.all(Array.from({ length: count }, (_, i) => registry.release(i + 1)));
  const stable = async (v: Version): Promise<OnChain> => {
    const r = all.find((x) => x?.ring === 1 && x.meta.version === v);
    if (!r) throw new Error(`The registry doesn't know release ${v}.`);
    return {
      meta: r.meta,
      asScheduled: { id: r.id, meta: r.meta, notice_secs: 14n * config.day_secs, activates: r.activates, revoked: false },
      approvals: await registry.approvals(r.id, config.release_policy.auditors),
    };
  };
  const [good, evil] = await Promise.all(VERSIONS.map(stable));
  return {
    running: codes.map((x) => x.version) as Drill["running"],
    policy: config.release_policy,
    daySecs: config.day_secs,
    releases: { "3.0.0": good!, "3.1.0-drill": evil! },
  };
}

/** Compares the files in this repository with the hashes the council put on chain. */
export async function sameFiles(v: Version, meta: ReleaseMeta): Promise<boolean> {
  const sha = async (text: string) => toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
  const [dar, spec] = await Promise.all([sha(FILES[v].dar), sha(FILES[v].diff)]);
  return dar === toHex(meta.dar_report_hash) && spec === toHex(meta.spec_diff_hash);
}
