# 10: Review and approve every pending Rule from the list

## Action and scope
The Rule list shows the full text of each Rule waiting for approval, or its diff against the approved version, with an Approve button. Approving there brings the PO back to the list, at the next Rule waiting. Approved Rules open in place. Questioning, answering, withdrawing, archiving and the icebox join the list when slice 2 builds them.

## Expected output and done criteria
- [x] The PO reads the sentence, examples and reason of every pending version without leaving the list, and approves each one there.
- [x] After an approval, the outcome takes focus right above the next Rule waiting, with that Rule in view.
- [x] A Rule with an approved version and a pending change shows the diff and says which version it changes.
- [x] The second click of a double click does not approve the next Rule.
- [x] A version replaced after the list was opened is not approved, as on the Rule page.
- [x] The Rule page shows unchanged text next to a pending change.

## Validation
Web tests on Node and inside the Workers runtime; axe on the list with new, changed and approved Rules; keyboard focus and double click in Chromium.

## References
Decision: Beto, 2026-12-22 (list with every action; Approve first, the others with slice 2). Ticket 03.

## Prerequisites
03, 04.

## Readiness
Ready.
