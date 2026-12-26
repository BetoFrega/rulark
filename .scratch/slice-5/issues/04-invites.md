# 04: An administrator invites a person by email or with a link

## Action and scope
An administrator chooses the roles, then has Rulark email a single-use link or copies it. The person opens the link, signs in with GitHub and joins the space. Administrators see the open invites and can cancel them, remove people, and any member can leave.

## Expected output and done criteria
- [x] The examples of these Rules hold, for access to a whole space. Access to single products is ticket 05.
- [x] The examples of RULARK-036 and RULARK-044 about a person who joined through an invite hold, and the one of RULARK-043 about leaving.
- [x] The database stores a hash of the invite token, never the token, and no log line has it.
- [x] When two people open the same link at the same time, only one joins. When one person accepts two invites at the same time, they get the roles of both. A member who accepts an invite gets its roles in addition to theirs, and a link with nothing new for them stays open.
- [x] The forms of the Members page say which space they are for, and Rulark refuses one for a space the person is not in.
- [x] The invite email, in text and in HTML, escapes the name of the space, and Gmail does not turn the name into a link. Checked for the escaping. A name that Gmail would turn into a link is refused by RULARK-059, which ticket 03 builds with the form that names a space.
- [x] The entry file passes the email service into the app, as it does with the rate limit, so the core and the Node entries do not depend on Cloudflare.
- [x] The README says how an operator sets up sending.

## Validation
Core and web tests on Node and inside the Workers runtime, with a fake email service; one real email received from the deployed Rulark and read in Gmail; axe on the new pages.

Not done yet: the real email from the deployed Rulark, which needs the deploy.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [031](https://rulark.frega.workers.dev/rules/RULARK-031), [032](https://rulark.frega.workers.dev/rules/RULARK-032), [036](https://rulark.frega.workers.dev/rules/RULARK-036), [043](https://rulark.frega.workers.dev/rules/RULARK-043), [044](https://rulark.frega.workers.dev/rules/RULARK-044), [045](https://rulark.frega.workers.dev/rules/RULARK-045), [046](https://rulark.frega.workers.dev/rules/RULARK-046), [047](https://rulark.frega.workers.dev/rules/RULARK-047), [048](https://rulark.frega.workers.dev/rules/RULARK-048).

## Prerequisites
02. The Rules above and RULARK-059, the limits of a space's name, approved. The operator chooses the address that sends the emails.

## Readiness
Built. RULARK-045 and RULARK-048 are complete only with ticket 05, which adds the invites to single products.
