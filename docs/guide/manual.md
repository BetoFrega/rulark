# Manual

## Product, Area, Rule

A **product** has a name and a prefix, and can have one GitHub repository connected. A **Rule** belongs to one product, and its id is the prefix and a number: `SHOP-001`. An **Area** groups Rules of a product.

A Rule has a sentence, and optionally examples and a reason.

## Versions and status

| State | It means |
| --- | --- |
| Pending | A version waits for a person's approval. |
| Approved | A version is in effect. |

An approved Rule with a pending change has both. A person can withdraw the pending change, with a reason.

A Rule is in one place: **active**, **icebox** or **archived**.

## Delta

The difference between the last version someone took to build and the latest approved one. It can be taken by one person at a time, and released.

## Marks

**Merged**, **Deployed** and **Tested**: see [See what is built](how-to/see-what-is-built.md).

## Spaces and roles

On a Rulark that requires sign-in, products live in a **space**, such as a company or a team. A local Rulark has no sign-in and no roles.

| Role | Lets a person |
| --- | --- |
| Writes | Create and change Rules, withdraw a pending change, answer questions, archive and unarchive Rules never approved |
| Approves | Approve versions and withdraw approval, set priority, move Rules to and from the icebox and the archive |
| Builds | Take and release Deltas, record pull requests |
| Administers | Invite and remove people, change roles, register products, connect repositories |

Anyone who can see a product can read its Rules, ask questions and mark a Rule for refinement, without a role. A marked Rule cannot be approved. An agent can do only what the person who authorized it can, in the spaces that person ticked. It cannot invite people or change roles: those are only in the web app.

## Limits

| What | At most |
| --- | --- |
| Sentence, and each example | 2,000 characters |
| Examples in a version | 20 |
| Reason, question, answer | 4,000 characters |
| One request | 1 MB; 5 MB for the status that CI sends |

A text stored before stays as it is.

On a Rulark that requires sign-in, an agent that made no request for 90 days loses its access, and is authorized again as a new one. What it did stays.
