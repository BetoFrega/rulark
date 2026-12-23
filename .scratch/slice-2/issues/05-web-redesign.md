# 05: Show every Rule and act on one without losing the list

## Action and scope
Replace the web app's single long list, where 20 Rules open in full took more than 8 screens, with the list of all Rules beside the one that is open. Apply the brand's colors and fonts, in light and dark. Cover every page: Rules, sign-in, consent, refusals and errors. No approved Rule changes.

## Expected output and done criteria
- [x] The list shows every Rule with its state and open questions; the open Rule shows its full text, history and actions beside it. A narrow screen shows one at a time.
- [x] After an approval, the next Rule waiting opens with the outcome on top, and Approve stays in the same place.
- [x] A change marks only the words it alters.
- [x] Search by id, text or Area and the open-questions filter survive opening a Rule and acting on one.
- [x] A refused or expired form says nothing was saved and keeps what the person typed.
- [x] Signing in returns to the page asked for; a person can sign out, and choose another GitHub account when refused.
- [x] Every journey works without the browser script; keeping a typed text after a lost session, local times and the theme choice need it.

## Validation
Web and sign-in tests on Node and Workers; browser tests for focus, double clicks, drafts, search, themes and narrow screens; axe on each page, with contrast in both themes.

## References
[Slice 2](../../../docs/slices/slice-2.md), [accessibility baseline](../../../ACCESSIBILITY.md).

## Prerequisites
01 to 04.

## Readiness
Done.
