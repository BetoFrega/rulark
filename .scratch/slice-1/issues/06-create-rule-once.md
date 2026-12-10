# 06: Retrying create_rule does not create a second Rule

## Action and scope
`create_rule` takes an optional idempotency key: a retry with the same key and content returns the Rule the first call created, and the same key with different content is refused. Independently, a sentence that another Rule in the same Area already has (its sentence in effect or its pending one) is refused with that Rule's id. Creations with the same key, or in the same Area, run one at a time, so two identical calls at once create one Rule.

## Expected output and done criteria
- [x] Calling `create_rule` twice with the same key and content returns the same RULE-ID and creates one Rule.
- [x] Reusing a key with different content returns a clear error naming the Rule it created.
- [x] A sentence already in the same Area is refused with the existing RULE-ID; another Area or a superseded sentence is allowed.
- [x] Two identical `create_rule` calls at the same moment create one Rule.

## Validation
Core and MCP tests, including a race test on two database connections.

## References
Decision: Beto, 2026-12-10 (both protections). Ticket 02. Google AIP-155 (request identification), Stripe idempotent requests.

## Prerequisites
02.

## Readiness
Done.
