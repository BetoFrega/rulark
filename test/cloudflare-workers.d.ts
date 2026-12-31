// The part of the Workers runtime that src and the tests use; @cloudflare/workers-types would replace the globals of Node.
declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
  export class DurableObject<Env = Record<string, unknown>> {
    constructor(ctx: import("@cloudflare/workers-types").DurableObjectState, env: Env);
    protected readonly ctx: import("@cloudflare/workers-types").DurableObjectState;
    protected readonly env: Env;
  }
}
