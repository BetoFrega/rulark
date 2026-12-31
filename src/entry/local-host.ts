// An entry without login only accepts connections from this machine.
export const HOST = "127.0.0.1";

// Listening on localhost is not enough: a site can point its own hostname at 127.0.0.1 (DNS rebinding)
// and then read pages or submit the Approve form as a same-origin request. So the Host header must
// name this machine too.
export function onlyLocalHost(fetch: (request: Request) => Response | Promise<Response>) {
  return (request: Request) => {
    const host = new URL(request.url).hostname;
    if (host !== HOST && host !== "localhost") return new Response("Rulark only answers requests addressed to localhost.", { status: 403 });
    return fetch(request);
  };
}
