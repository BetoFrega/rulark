// A Rulark on one's own machine only accepts connections from it.
export const HOST = "127.0.0.1";

// The header in which src/entry/node-local-front.ts puts its token.
export const FRONT_HEADER = "x-rulark-front";

export const NOT_LOCAL = "Rulark only answers requests addressed to localhost.";

// Listening on localhost is not enough: a site can point its own hostname at 127.0.0.1 (DNS rebinding)
// and then read pages or submit the Approve form as a same-origin request. So the Host header must
// name this machine too.
export const isLocalHost = (hostname: string) => hostname === HOST || hostname === "localhost";

export function onlyLocalHost(fetch: (request: Request) => Response | Promise<Response>) {
  return (request: Request) => (isLocalHost(new URL(request.url).hostname) ? fetch(request) : new Response(NOT_LOCAL, { status: 403 }));
}
