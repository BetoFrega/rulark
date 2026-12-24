# 07: One person or space cannot stop Rulark for the others

## Action and scope
Each person has a limit of requests per minute, shared by the web app and their agents. The operator blocks and unblocks a person or a space with a command, without a deploy.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] The limit counts all the requests of a person together, whatever the Cloudflare location they reach. The rate limit binding that the open routes use counts per location; a Durable Object per person is the candidate that counts strictly ([strict limits](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)). The entry file passes the counter into the app, so the Node entries do not depend on Cloudflare.
- [ ] A refused request stops before the query it asked for.
- [ ] A blocked space refuses the evidence its repository's CI sends.
- [ ] The README has the commands to block and unblock.

## Validation
Web and MCP tests on Node and inside the Workers runtime; axe on the page of a blocked space and on the page that refuses a request over the limit.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [033](https://rulark.frega.workers.dev/rules/RULARK-033), [034](https://rulark.frega.workers.dev/rules/RULARK-034), [035](https://rulark.frega.workers.dev/rules/RULARK-035).

## Prerequisites
03. The Rules above approved.

## Readiness
Blocked by 03.
