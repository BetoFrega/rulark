// Logging follows OBSERVABILITY.md: one JSON object per line on stderr, a constant
// event name, variable data in fields. console.error writes to stderr on Node and
// to the Workers log stream on Cloudflare.
export type Log = (event: string, fields: Record<string, unknown>) => void;

export const logToStderr: Log = (event, fields) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
};

export function describeError(error: unknown): { message: string; stack?: string } {
  return error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) };
}
