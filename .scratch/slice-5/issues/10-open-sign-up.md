# 10: Anyone with a GitHub account can use Rulark

## Action and scope
The allowlist becomes optional. When every other ticket is done and checked on the deployed Rulark, Rulark's own Rulark removes its allowlist.

## Expected output and done criteria
- [ ] The examples of RULARK-003 hold.
- [ ] An allowlist that is set but empty or malformed stops the app from starting, instead of opening it to everyone.
- [ ] Before the allowlist is removed, two GitHub accounts on it go through the whole path on the deployed Rulark: create a space, invite, change roles, authorize an agent, remove, delete.
- [ ] A space that only typed the name of a repository cannot keep its owner from connecting it: today the first space to name it keeps it, with no proof of ownership (RULARK-053).
- [ ] A security review of the slice has no open finding that lets a person read another space.
- [ ] [OBSERVABILITY.md](../../../OBSERVABILITY.md) is revised for a Rulark that serves other teams, and covers failed emails, deletions, decryption and migrations of one space.
- [ ] A separate pull request removes the allowlist, and stays a draft until Beto Frega approves the removal: a pull request marked ready can merge and deploy without another confirmation.

## Validation
Web and MCP tests on Node and inside the Workers runtime, then the path above on the deployed Rulark.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [003](https://rulark.frega.workers.dev/rules/RULARK-003).

## Prerequisites
01 to 09 and 11. RULARK-003 v2 approved.

## Readiness
Blocked by 01, 02, 03, 04, 05, 06, 07, 08, 09 and 11.
