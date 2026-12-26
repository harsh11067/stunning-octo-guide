import { StrKey, contract, type xdr } from "@stellar/stellar-sdk";
import { ACCOUNT_SPEC, CANARY_SPEC, INCIDENTS_SPEC, LIFEBOAT_SPEC, POLICY_SPEC, RELEASES_SPEC, RESCUE_FACTORY_SPEC, RESCUE_SPEC, VERIFIER_SPEC } from "./specs.generated.ts";

const table = (spec: string[]): Map<number, string> =>
  new Map(new contract.Spec(spec).errorCases().map((c) => [c.value, String(c.name)]));

/** Names for error codes. The address says which contract raised the error. */
export type ErrorNames = Map<number, string> | ((code: number, contract?: string) => string | undefined);

/** Contract error names by code, read from the contracts' own specs. */
export const ACCOUNT_ERRORS = table(ACCOUNT_SPEC);
export const CANARY_ERRORS = table(CANARY_SPEC);
export const POLICY_ERRORS = table(POLICY_SPEC);
export const VERIFIER_ERRORS = table(VERIFIER_SPEC);
export const RESCUE_ERRORS = table(RESCUE_SPEC);
export const RESCUE_FACTORY_ERRORS = table(RESCUE_FACTORY_SPEC);
export const RELEASE_ERRORS = table(RELEASES_SPEC);
export const INCIDENT_ERRORS = table(INCIDENTS_SPEC);
export const LIFEBOAT_ERRORS = table(LIFEBOAT_SPEC);

export class QuantaError extends Error {
  /** Contract error name, `"InvalidSignature"`, `"NonceUsed"` or `"Unknown"`. */
  readonly code: string;
  readonly detail: string;
  /** Stroops that it cost, if the transaction landed and then failed. */
  fee?: bigint;
  constructor(code: string, detail: string) {
    super(code === "Unknown" ? detail : code);
    this.name = "QuantaError";
    this.code = code;
    this.detail = detail;
  }
}

/** The transaction was sent, and nobody can say yet what became of it. */
export class OutcomeUnknown extends Error {
  override readonly name = "OutcomeUnknown";
}

type HostErrorJson = Record<string, string | number>;
interface LoggedError {
  error: HostErrorJson;
  contract?: string;
  text: string;
}

/** Error codes in the order the host logged them. */
function loggedErrors(events: xdr.DiagnosticEvent[]): LoggedError[] {
  return events.flatMap((e) => {
    const [kind, error] = e.event.body.v0.topics.map(
      (t) => t.toJson() as { symbol?: string; error?: HostErrorJson },
    );
    if (kind?.symbol !== "error" || !error?.error) return [];
    const id = e.event.contractId;
    return [{ error: error.error, text: JSON.stringify(e.event.body.v0.data.toJson()), contract: id ? StrKey.encodeContract(id.toBytes()) : undefined }];
  });
}

/**
 * Turns the diagnostic events of a failed call into a typed error. The host
 * logs the root cause first and then every frame that wraps it.
 */
export function parseError(
  message: string,
  events: xdr.DiagnosticEvent[],
  names: ErrorNames = ACCOUNT_ERRORS,
): QuantaError {
  const nameOf = typeof names === "function" ? names : (n: number) => names.get(n);
  for (const { error: e, contract, text } of loggedErrors(events)) {
    if (e.crypto === "invalid_input") return new QuantaError("InvalidSignature", message);
    if (e.auth === "existing_value") return new QuantaError("NonceUsed", message);
    if (e.auth === "invalid_input" && text.includes("signature has expired")) return new QuantaError("AuthorizationExpired", message);
    const name = typeof e.contract === "number" ? nameOf(e.contract, contract) : undefined;
    if (name) return new QuantaError(name, message);
  }
  const log = events.map((e) => JSON.stringify(e.event.body.toJson())).join("\n");
  return new QuantaError("Unknown", log ? `${message}\n${log}` : message);
}
