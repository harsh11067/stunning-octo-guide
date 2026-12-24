import { QuantaError } from "@quantaswitch/sdk";

/** What the contract's refusals mean to the person reading them. */
const MEANING: Record<string, string> = {
  InsufficientSignature: "An Ed25519 signature alone isn't enough for this.",
  AllowanceExceeded: "That is more than the Ed25519 key may still spend.",
  SessionCapExceeded: "That is more than this session may still spend.",
  SessionExpired: "This session has expired.",
  SessionNotFound: "This session no longer exists.",
  NoClassicalKey: "The Ed25519 key was deleted from the account.",
  LockedDown: "The account is locked down, so Ed25519 is refused.",
  InvalidSignature: "The signature isn't valid.",
  NonceUsed: "That authorization was already used. It works only once.",
  BreakGlassInvalid: "These words don't belong to this account's current sheet, or they were already used.",
  RecoveryNotReady: "The recovery delay hasn't passed yet.",
  HybridDwellNotMet: "Hybrid started moments ago. Wait for the next ledger and try again.",
  LiftNotReady: "The lockdown can't be lifted yet. The waiting period is still running.",
  PermanentLockdown: "This lockdown is permanent.",
  CanaryNotAlive: "One of the canaries has already tripped or can't be read.",
  ClassicalGuardian: "A guardian with a G address signs with Ed25519, which no longer counts.",
  InvalidConfig: "The contract didn't accept these settings.",
  TooManySessions: "There are too many sessions. Revoke one first.",
  SessionScope: "A session key can only send tokens it has a limit for.",
};
export const meaning = (code: string): string => MEANING[code] ?? `The contract refused it (${code}).`;

export function friendly(e: unknown): string {
  if (e instanceof QuantaError) return e.code === "Unknown" ? e.detail.split("\n")[0]!.slice(0, 240) : meaning(e.code);
  if (e instanceof DOMException && e.name === "NotAllowedError") return "The passkey prompt was closed or timed out.";
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return "The network can't be reached. Check your connection and try again.";
  return e instanceof Error ? e.message : String(e);
}
