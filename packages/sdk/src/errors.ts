import { contract, type xdr } from "@stellar/stellar-sdk";
import { ACCOUNT_SPEC, CANARY_SPEC, POLICY_SPEC, VERIFIER_SPEC } from "./specs.generated.ts";

const table = (spec: string[]): Map<number, string> =>
  new Map(new contract.Spec(spec).errorCases().map((c) => [c.value, String(c.name)]));

/** Contract error names by code, read from the contracts' own specs. */
export const ACCOUNT_ERRORS = table(ACCOUNT_SPEC);
export const CANARY_ERRORS = table(CANARY_SPEC);
export const POLICY_ERRORS = table(POLICY_SPEC);
export const VERIFIER_ERRORS = table(VERIFIER_SPEC);

export class QuantaError extends Error {
  /** Contract error name, `"InvalidSignature"`, `"NonceUsed"` or `"Unknown"`. */
  readonly code: string;
  readonly detail: string;
  constructor(code: string, detail: string) {
    super(code === "Unknown" ? detail : code);
    this.name = "QuantaError";
    this.code = code;
    this.detail = detail;
  }
}

type HostErrorJson = Record<string, string | number>;

/** Error codes in the order the host logged them. */
function loggedErrors(events: xdr.DiagnosticEvent[]): HostErrorJson[] {
  return events.flatMap((e) => {
    const [kind, error] = e.event.body.v0.topics.map(
      (t) => t.toJson() as { symbol?: string; error?: HostErrorJson },
    );
    return kind?.symbol === "error" && error?.error ? [error.error] : [];
  });
}

/**
 * Turns the diagnostic events of a failed call into a typed error. The host
 * logs the root cause first and then every frame that wraps it.
 */
export function parseError(
  message: string,
  events: xdr.DiagnosticEvent[],
  names: Map<number, string> = ACCOUNT_ERRORS,
): QuantaError {
  for (const e of loggedErrors(events)) {
    if (e.crypto === "invalid_input") return new QuantaError("InvalidSignature", message);
    if (e.auth === "existing_value") return new QuantaError("NonceUsed", message);
    const name = typeof e.contract === "number" ? names.get(e.contract) : undefined;
    if (name) return new QuantaError(name, message);
  }
  const log = events.map((e) => JSON.stringify(e.event.body.toJson())).join("\n");
  return new QuantaError("Unknown", log ? `${message}\n${log}` : message);
}
