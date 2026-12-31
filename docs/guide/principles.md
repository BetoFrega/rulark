# Principles

## 1. All the rules in one place, each with its status

The question "how does the product behave, and is that already true?" has one place to be answered.

## 2. A Rule is a sentence you can check

"The product does this, or it does not." Words that cannot be checked, such as "fast" or "user friendly", do not make a Rule. One behavior per Rule, so a person can approve or refuse it on its own.

## 3. Agents fill gaps, so the gaps must be visible

No request states every rule. To build at any speed, a development agent has to fill small gaps with sensible rules, drawn from the rules around them. Developers have always done this: a product manager asks for a feature, and whoever builds it uses good sense for the rest.

That is mostly good. The risk is that the choice stays in the code, where nobody decides on it. So the choice is written down as a Rule, where a person can approve it, change it or set it aside.

## 4. Approval gates production, not development

Two things that are easy to mix up:

- **By default, a rule reaches production only after a person approves it.**
- **A rule that is not approved yet does not stop development.**

Rulark does not enforce either today:

- It stops no merge and no deploy. It shows which Rules are approved and which are in production.
- An agent with the [repository setup](how-to/set-up-your-repository.md) asks you when it finds a gap, and builds your answer. It builds the text of a Rule that was never approved only when you ask for it.

## 5. A person approves

Agents write Rules and get no tool to approve them. Approval happens in the web app, and records who did it.

## 6. The code shows how it works, not how it should

When code and an approved Rule disagree, a person decides which one is wrong. The `rulark` plugin tells an agent to say so before it builds either side, and not to rewrite the Rule to match the code.

## 7. Status comes from evidence

Nobody ticks a box to say that a rule is done. Merged, Deployed and Tested come from pull requests, deployments and test reports on GitHub. Tested means that every test naming the Rule passed. It does not mean that those tests check the sentence well: that is for code review.

## 8. An approved version does not change

A new wording is a new version. The approved one stays in effect until a person approves the next, and the history keeps them.
