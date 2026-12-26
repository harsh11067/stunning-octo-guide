/** Real thefts, replayed on testnet against two accounts each. */
export * from "./incidents.ts";
export { type Guard, type LabNet, Lane, type LaneResult, STAKE, type Step, type VerifierTool, Victim, type Who, guards } from "./kit.ts";
import { type LabNet, Lane, type LaneResult, type Step, XLM } from "./kit.ts";
import { SCENARIOS } from "./scenarios.ts";
export { FRIEND, TWIN } from "./scenarios.ts";

export type SideName = "baseline" | "shielded";
export interface Replay {
  baseline: LaneResult;
  shielded: LaneResult;
}

/** Replays that need the separate verifier program. */
export const NEEDS_VERIFIER: readonly string[] = ["bybit"];

export async function runSide(id: string, side: SideName, net: LabNet, onStep: (s: Step) => void = () => {}): Promise<LaneResult> {
  const scenario = SCENARIOS[id];
  if (!scenario) throw new Error(`there is no replay called ${id}`);
  const lane = await Lane.open(net, onStep);
  const { account, lost } = await scenario[side](lane);
  return { account, steps: lane.steps, lost: Number(lost) / Number(XLM) };
}
