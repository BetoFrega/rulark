// Logging follows OBSERVABILITY.md: one JSON object per line on stderr, a constant
// event name, variable data in fields. console.error writes to stderr on Node and
// to the Workers log stream on Cloudflare.
import { DrizzleQueryError } from "drizzle-orm/errors";

export type Log = (event: string, fields: Record<string, unknown>) => void;

export const logToStderr: Log = (event, fields) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};

// A Drizzle query error quotes the query's parameters, which can be Rule text (OBSERVABILITY.md §4);
// the driver error it wraps names the failure without them.
export const withoutParameters = (error: unknown): unknown => (error instanceof DrizzleQueryError && error.cause ? withoutParameters(error.cause) : error);

export function describeError(thrown: unknown): { message: string; stack?: string } {
  const error = withoutParameters(thrown);
  return error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) };
}

// An email error without its message, which can quote the address (OBSERVABILITY.md §4).
export function describeEmailError(error: unknown) {
  return { code: error instanceof Error && "code" in error ? error.code : undefined, name: error instanceof Error ? error.name : typeof error };
}
