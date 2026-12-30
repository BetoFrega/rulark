# 14: One address cannot be mailed by many accounts

## Action and scope
Rulark Cloud sends at most five confirmation links a day for one account ([CLOUD-034](https://rulark.frega.dev/rules/CLOUD-034)). Several accounts can each type the same address. Cap the links sent to one address too.

## Expected output and done criteria
- [ ] A Rule says how many links a day one address can receive.
- [ ] Requests from different accounts for the same address stop at that number, also when made at the same moment.

## Validation
A test with two accounts and one address.

## References
[`src/cloud/email.tsx`](../../../src/cloud/email.tsx).

## Prerequisites
None.

## Readiness
Ready.
