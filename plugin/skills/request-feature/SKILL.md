---
name: request-feature
description: Use when Rulark itself gets in your way (no MCP tool for what you need, one call repeated per Rule, far more data than you asked for, a manual workaround, an unclear refusal), or when a person wishes Rulark did something, to write a feature request for Rulark.
---

# Request a feature in Rulark

Agents are Rulark's main users, and its maintainer learns what they lack only when they say so. When Rulark costs you extra work, ask for what would have spared it, even when you found a way around it. The workaround is the evidence.

This is about Rulark, not about the product you are working on: a wish for that product is a Rule, written through [write-rules](../write-rules/SKILL.md).

## When to raise it

Note the friction when you meet it and finish the person's task first. Then offer the request once, at the end of your report. If the person declines, drop it.

Skip what Rulark does on purpose: only a person approves a Rule, and each action needs its role. A missing role is for whoever administers the space to give.

## Write it

One request per issue, in English:

- **Title:** what an agent or person cannot do today, in one line.
- **What I was trying to do:** the task, in general terms.
- **What happened:** the tools called and what they returned or lacked. Count the cost when you can: calls, size of the result, steps by hand.
- **What would help:** the behavior you want. Mark it as a suggestion; the problem matters more than your solution.
- **Version:** `version` in this plugin's `.claude-plugin/plugin.json`, two folders above this skill's.

## Keep the product out

The issue is public, and the product you work on may be private or belong to someone else. Before you show the draft, check each name, id, link, number and quote in it. Keep only what comes from Rulark itself, such as tool names, parameters and generic error text. Replace the rest with an invented shop: SHOP-005, "refunds take 5 days". Leave out the names of people, companies, spaces, products and repositories, the text of any Rule or question, and links to this session. Round the counts. If the request makes no sense without a private detail, do not write it; tell the person why.

A flaw that shows someone data they should not see, or lets them skip a role, does not go in a public issue. Tell the person instead.

## Hand it over

1. Search https://github.com/BetoFrega/rulark/issues for the same problem when you can reach it, using only generic words. On a match, give the person its link and a comment with what your case adds, instead of a new issue.
2. Show the person the title and the whole body, and say that the issue will be public under their GitHub account.
3. Give them a link that opens the issue already filled in: `https://github.com/BetoFrega/rulark/issues/new?title=<title>&body=<body>`, both percent-encoded with a tool, not by hand. Keep the body under 2,000 characters, because GitHub refuses a URL that is too long.

The person submits the issue on GitHub. Until they say they did, report it as drafted, not as filed.
