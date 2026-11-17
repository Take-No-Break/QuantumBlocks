/** An expected failure that a tool reports to the agent as an error result (never a crash). */
export class ToolError extends Error {
  readonly code: string;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(code: string, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.details = details;
  }
}

export interface ErrorJson {
  readonly code: string;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

/** The error as plain JSON: `{code, message, details?}`. Unexpected errors get the code "internal". */
export function errorJson(error: unknown): ErrorJson {
  if (error instanceof ToolError) return { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) };
  // Core functions signal bad input (unknown orbital, bad id, mismatched geometry) with RangeError.
  if (error instanceof RangeError) return { code: "invalid-input", message: error.message };
  return { code: "internal", message: error instanceof Error ? error.message : String(error) };
}
