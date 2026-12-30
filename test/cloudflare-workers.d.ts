// Minimal typing for the Workers test runtime module used by test/env.workers.ts and test/durable-object.
declare module "cloudflare:workers" {
  export const env: unknown;
  export class DurableObject {}
}
