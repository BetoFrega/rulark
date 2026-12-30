# Accessibility baseline

## 1. Scope and standard

The Rulark web app: the home page of Rulark Cloud and its public Rule pages, the list of Rules, the open Rule with its diff and actions, sign-in and consent. Target: [WCAG 2.2](https://www.w3.org/TR/WCAG22/) Level AA for every complete journey, including loading, empty, error and recovery states. The MCP server and the CLI have no visual surface; their text output must be plain and self-explanatory.

## 2. Supported platforms

Current versions of Chrome, Firefox and Safari on desktop. Keyboard only. Screen readers: VoiceOver on macOS and NVDA on Windows. Zoom to 200% and a 320 px wide viewport.

## 3. Interaction and semantics

- Every journey works without the browser script, which only adds comfort.
- Use native HTML elements (links, buttons, forms, tables, headings) before custom widgets.
- Every action works with the keyboard. Focus is visible, follows reading order, and returns to a sensible place after an action (for example after Approve).
- Every control has an accessible name that says what it does ("Approve SHOP-012 v3", not "OK").

## 4. Visual, content and state

- Status (pending, approved) is never shown by color alone; it has text.
- Diffs mark additions with an underline and removals with a strikethrough, as well as color, and name both in text for screen readers.
- Contrast meets AA in the light and the dark theme; the home page looks the same in both. Text reflows at 320 px and 200% zoom without loss.
- Errors and confirmations are announced (for example with a live region) and say what to do next.

## 5. Verification

The tests in `test/web-a11y.node-test.ts` run in CI, and no PR needs a check by a person.

- Each web page has an axe check in each state the page has.
- Each journey that a PR adds or changes has a browser test, new or existing, that completes it with the keyboard only: it moves with `tabTo`, which also checks that each stop has a focus outline, finds controls by accessible name, and checks that the outcome is in a live region and where the focus lands (`expectOutcome`).
- Not verified: what VoiceOver and NVDA say, Firefox and Safari, and whether the focus outline has enough contrast or is covered. The tests read roles, names, focus and live regions in Chromium only.
- Automated checks alone do not support a conformance claim.

## 6. Ownership and exceptions

The maintainer owns accessibility regressions. Record an exception in the PR with the unmet criterion, affected journey, workaround, and when it will be fixed.
