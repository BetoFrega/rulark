# Tracker labels

The tracker is Markdown (see [issue-tracker.md](issue-tracker.md)). Labels map to the Readiness line of a ticket, except categories, which go on a `Labels:` line under the title.

| Canonical purpose | Value used here | Kind |
| --- | --- | --- |
| needs triage | `Needs triage.` | workflow state |
| needs information | `Needs info.` | workflow state |
| ready for agent | `Ready.` | workflow state |
| ready for human | `Ready.` plus `Labels: human` | workflow state + category |
| will not fix | `Won't do.` | workflow state |
| low information density | `Labels: low-info-density` | additive category |
