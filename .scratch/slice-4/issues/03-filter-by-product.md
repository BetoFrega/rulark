# 03: The Rule list can be filtered to one product

## Action and scope
The Rule list gains a filter by product that works with the search and the open questions filter and travels in the address, as they do. Without a filter, the list shows every product, and its Areas say which product they belong to.

## Expected output and done criteria
- [ ] The examples of RULE-083 hold.
- [ ] After an approval, the next Rule that opens respects the filter.
- [ ] Two products with an Area of the same name show as two Areas.
- [ ] With a single product, the list shows no filter.
- [ ] A filtered list that is empty says which product it is filtered to and offers to show all.

## Validation
Web tests; axe on the list with two products, on a wide screen and on a phone.

## References
[Slice 4](../../../docs/slices/slice-4.md). Rule [083](https://rulark.frega.workers.dev/rules/RULE-083).

## Prerequisites
02, so that there is a second product to show. RULE-083 approved.

## Delivery
In one pull request with 01 and 02.

## Readiness
Blocked by 02.
