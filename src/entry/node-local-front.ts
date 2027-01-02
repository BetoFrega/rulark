// The only way into the Rulark that npm run local starts. Wrangler takes the address of a request from a header that any site can send,
// so its Worker cannot tell which host a request was for: this looks first, and signs what it passes on with a token.
import { createServer, request as ask, type Server } from "node:http";
import { pipeline } from "node:stream";
import { FRONT_HEADER, HOST, isLocalHost, NOT_LOCAL } from "./local-host";

const NOT_READY = "Rulark is not ready. Try again in a few seconds.";

// port: where Wrangler listens, once it does.
export function localFront(port: () => number | undefined, token: string): Server {
  return createServer((request, response) => {
    const refuse = (status: number, message: string) => void response.writeHead(status, { "content-type": "text/plain" }).end(message);
    const host = URL.parse(`http://${request.headers.host}`);
    if (!host || !isLocalHost(host.hostname)) return refuse(403, NOT_LOCAL);
    const url = URL.parse(request.url!, host);
    // Wrangler's own pages, such as the one that runs the daily erasure.
    if (!url || url.pathname.startsWith("/cdn-cgi/")) return refuse(404, "Not found");
    const to = port();
    if (!to) return refuse(502, NOT_READY);
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith("mf-")));
    const passed = ask({ host: HOST, port: to, method: request.method, path: url.pathname + url.search, headers: { ...headers, [FRONT_HEADER]: token } }, (answer) => {
      response.writeHead(answer.statusCode!, answer.rawHeaders);
      // Ends the response when Wrangler cuts the answer, which pipe would leave open.
      pipeline(answer, response, () => {});
    });
    passed.on("error", () => (response.headersSent ? response.destroy() : refuse(502, NOT_READY)));
    response.on("close", () => passed.destroy());
    request.pipe(passed);
  });
}
