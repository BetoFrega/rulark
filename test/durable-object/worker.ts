import { DurableObject } from "cloudflare:workers";

export class Space extends DurableObject {}

export default { fetch: () => new Response(null, { status: 404 }) };
