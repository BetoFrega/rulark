# Why use Rulark

**So that your team has all of the product's rules in one place, each with its status.**

A feature usually starts in a document: the product owner writes what it should do, the developers discuss it, and it changes. Then building starts.

- Small questions come up that the document does not answer. There are many, and many go straight into the software: whoever builds picks an answer.
- Some are asked in chat. The answer often never gets back to the document.
- Months later, someone asks how the product behaves. The code says how it works. It does not say whether it was meant to work that way.
- A closed ticket does not say that a rule is in production, or that a test checks it.

With Rulark:

- Each behavior is a **Rule**: one sentence that a person can check as "the product does this or not", with examples and a reason.
- Agents write and read Rules through MCP. A person approves them in the web app.
- Each Rule shows whether it is Merged, Deployed and Tested, with a link to the pull request, deployment or CI run that shows it.
- A change to an approved Rule waits beside it, with what changed, until a person approves it.

## What Rulark does not do

- It does not stop a merge or a deploy.
- It does not tell anyone that a Rule waits for them: they open Rulark, or their agent lists what waits.
- It has no board for work or sprints.
