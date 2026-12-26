# Issue tracker: Markdown in this repository

Work lives in the repository as Markdown, one file per ticket. There is no external tracker. Feature requests from people who use the plugin arrive as [GitHub issues](https://github.com/BetoFrega/rulark/issues); one that is accepted becomes a ticket here. Once Rulark can track its own work (slice 2 onward), this may change.

## Layout

```text
docs/slices/<slice>.md                  the slice: usable result, scope, acceptance
.scratch/<slice>/issues/NN-<slug>.md    one ticket per file, numbered in dependency order
```

`<slice>` is `slice-1`, `slice-2`, … Numbers are never reused inside a slice.

## Ticket format

Title line `# NN: <outcome>`, then these sections: Action and scope; Expected output and done criteria (checkboxes); Validation; References; Prerequisites; Readiness. Append discussion under `## Comments`, newest last.

## Status

The `## Readiness` section holds one of these values on its first line:

| Value | Meaning |
| --- | --- |
| `Ready.` | Start prerequisites are met. |
| `Blocked by NN.` | Waits on ticket NN (name each blocker). |
| `Needs triage.` | Needs evaluation before it can be planned. |
| `Needs info.` | Waits on an answer; say from whom. |
| `Won't do.` | Intentionally not planned; say why. |
| `Done.` | All done criteria are checked and merged to `main`. |

## Operations

- **Find work:** list `.scratch/*/issues/` and read each ticket's Readiness line.
- **Create:** add the next number in the slice's folder; link blockers by number in Prerequisites.
- **Update:** edit the file in the same PR as the work; check the done criteria the PR satisfies.
- **Link:** reference tickets by path (`.scratch/slice-1/issues/02-rule-via-mcp.md`) in commits and PRs.
- **Publish:** a ticket is published when it is merged to `main`.
