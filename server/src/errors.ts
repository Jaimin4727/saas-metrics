export type PluginErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "STORAGE_ERROR"
  | "LIMIT_EXCEEDED";

/**
 * Error type surfaced to the host. Messages are safe to show verbatim:
 * they never include file-system paths beyond the sanitized key, and the
 * server holds no secrets that could leak through them.
 */
export class PluginError extends Error {
  constructor(
    public readonly code: PluginErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PluginError";
  }
}

export function isPluginError(e: unknown): e is PluginError {
  return e instanceof PluginError;
}
