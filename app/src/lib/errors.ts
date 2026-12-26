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
  UseQueue: "That much can't leave at once. It has to wait in the queue, where others can stop it.",
  QueueNotReady: "The payment's waiting time isn't over yet.",
  TierTooLow: "This key can't undo what a stronger key did.",
  QueueFull: "Too many payments are waiting already.",
  StaleEpoch: "The owner has voided every signature made before.",
  SignatureExpired: "The signature is genuine, but it has expired.",
  ValidityTooLong: "The signature would stay valid for longer than the account allows.",
  Frozen: "The account is frozen. Money can only go to its haven.",
  FreezeRateLimited: "This key already used its freeze this week.",
  NoHaven: "This account has no haven.",
  PendingNotReady: "The change's waiting time isn't over yet.",
  TierNotProvided: "The call claims more authority than the signature has.",
  NotHelper: "That address isn't one of the account's helpers.",
  ReleaseNotApproved: "The registry hasn't approved that code, or has revoked it.",
  PolicyNotViolated: "The release follows this account's rules, so there is nothing to refuse.",
  Contested: "The account is contested. Money can only go to its haven.",
  NotFrozen: "The account isn't frozen.",
  UnfreezeNotReady: "A freeze can be lifted after an hour at the earliest.",
  NotFound: "There is no such payment any more. It was called off.",
  NotAllowedForTier: "This key isn't allowed to do that.",
  InsufficientBalance: "The account doesn't hold that much.",
  NeverActive: "This account has never sent anything, so Stellar would accept the plan at once. Send any payment first.",
  NothingToMove: "This account holds nothing beyond the reserve that Stellar keeps.",
  BadDestination: "Choose another account to receive it, one that starts with G.",
  NotConfirmed: "Two different keys have to want this payment, and only one of them does.",
  Calm: "No canary has tripped and nobody has called distress, so the money stays where it is.",
  NotAboard: "This account has no lifeboat.",
  BadHaven: "The haven has to be a contract account that exists already.",
  InvalidPlan: "The contract didn't accept this plan. Every crew member may be named only once, and you can't be your own crew.",
  SessionScope: "A session key can only send tokens it has a limit for.",
};
export const meaning = (code: string): string => MEANING[code] ?? `The contract refused it (${code}).`;

export function friendly(e: unknown): string {
  if (e instanceof QuantaError) return e.code === "Unknown" ? e.detail.split("\n")[0]!.slice(0, 240) : meaning(e.code);
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return "The network can't be reached. Check your connection and try again.";
  return e instanceof Error ? e.message : String(e);
}
