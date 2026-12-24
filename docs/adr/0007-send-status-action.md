# ADR 0007: Other repositories send their evidence with a TypeScript action from this repository

Status: accepted · Date: 2026-12-24 · Decided by: Beto Frega · Replaces: the GitHub Action in Rust of [ADR 0001](0001-stack.md), and decision 4 of [ADR 0004](0004-status-evidence-from-ci.md)

## Context

[Slice 6](../slices/slice-6.md) connects a second repository, so the script that sends the evidence of this one has to run in another. ADR 0001 planned that Action in Rust, for a single binary and instant start-up on the customer's CI. The script exists in TypeScript, runs without any dependency, and has sent the evidence of this repository since slice 3.

GitHub runs JavaScript actions with a Node of its own ([metadata syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax#runs-for-javascript-actions)), and Node 24 runs TypeScript files by removing their types ([Node](https://nodejs.org/api/typescript.html)).

## Decision

1. The sender is the action in [`send-status`](../../send-status/action.yml), which other repositories use as `BetoFrega/rulark/send-status@main`. This repository's CI uses the same one.
2. It stays free of dependencies and of a build step: GitHub runs the source file itself.

The CLI of ADR 0001 is not affected.

## Alternatives considered

- The Action in Rust: it needs a rewrite of a script that works, and a binary to build and publish. Not needing Node is worth little where GitHub provides it.
- A copy of the script in each repository: each fix has to be repeated in all of them.

## Consequences

- A change to the action on `main` reaches every connected repository at its next run, so the action and the route it calls have to stay compatible with each other during a deploy.
- A repository that pins the action to a commit does not receive fixes until it updates the pin.
- The source can use only the TypeScript that Node removes: no enums, no parameter properties.

## Prediction

Tudo Macaé's CI sends its evidence with the action alone. Reopen if a repository needs the sender outside GitHub Actions.
