# 05: Write the rules of slice 2 inside Rulark

## Action and scope
Use Rulark's own Rulark (deployed in ticket 09) to store the Rules of slice 2: the path without a tracker, where an agent lists through MCP the Deltas nobody took and records the one it took, and the web app shows who took it. Also store the slice 1 Rules decided on 2026-12-10 (clearing the reason with `null`, withdrawing a pending change). The PO's agent writes them through MCP; the PO approves in the web app. Add an instruction to the repository (CLAUDE.md) so coding agents read approved Rules through MCP before implementing.

## Expected output and done criteria
- [x] The Rules of slice 2 are approved in the deployed Rulark for Rulark.
- [x] The repository's CLAUDE.md points to Rulark's MCP server (the repository's plugin).
- [x] Problems found while using it become new Rules or notes on slice 2.

## Validation
The PO opens the web list and sees slice 2's Rules as approved. A fresh agent, with only CLAUDE.md, can read those Rules.

## References
Slice 1, acceptance 8. Decisions: Beto, 2026-12-10: Ticketed is optional and appears only when a tracker is connected; slice 2 builds only the path without a tracker; who took a Delta is information on the Delta, not a rung; the first tracker (Jira or GitHub Issues) comes in a later slice.

## Prerequisites
09.

## Readiness
Blocked by 09.

## Progress
- 2026-12-12: a fresh Claude Code cloud session listed Rules through the `rulark` plugin (closes ticket 09's last criterion). Written through MCP, pending the PO's approval: Area Deltas, RULE-005 to RULE-008 (slice 2); Area Rules, RULE-001, RULE-002, RULE-004 and Area Access, RULE-003 (slice 1 decisions of 2026-12-10). AGENTS.md, which CLAUDE.md imports, tells coding agents to read approved Rules through that server.
- 2026-12-22: the PO approved RULE-001 to RULE-019 in the deployed Rulark after a refinement session. Problems found while using it became Rules: questioning and answering versions (RULE-013 to RULE-015), archiving and the icebox (RULE-016 to RULE-019), a required reason to withdraw (RULE-002) and for a change (RULE-012).
