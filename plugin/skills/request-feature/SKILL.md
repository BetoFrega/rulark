---
name: request-feature
description: Use when Rulark itself gets in your way (no MCP tool for what you need, one call repeated per Rule, far more data than you asked for, a manual workaround, an unclear refusal), or when a person wishes Rulark did something, to write a feature request for Rulark.
---

# Request a feature in Rulark

Rulark's maintainer learns what agents lack only when they say so. When Rulark costs you extra work, ask for what would have spared it, even when you found a way around it.

This is about Rulark, not about the product you are working on: a wish for that product is a Rule, written through [write-rules](../write-rules/SKILL.md).

## When to offer

Note the friction when you meet it, and finish the person's task first. Then search https://github.com/BetoFrega/rulark/issues for the same problem, when you can reach it, using only generic words. When an open issue already covers it and your case adds nothing, do not offer; if the person raised the wish, give them its link.

Offer the request once, at the end of your report. If the person declines, drop it.

Skip what Rulark does on purpose: only a person approves a Rule, and each action needs its role. A missing role is for whoever administers the space to give.

## Write it

One request per issue, in English:

- **Title:** what an agent or person cannot do today, in one line.
- **What I was trying to do:** the task, in general terms.
- **What happened:** the tools called and what they returned or lacked. Give the cost in round numbers when you can: calls, size of the result, steps by hand.
- **What would help:** the behavior you want. Mark it as a suggestion; the problem matters more than your solution.
- **Version:** `version` in this plugin's `.claude-plugin/plugin.json`, two folders above this skill's.

When an open issue covers the problem and your case adds something, write a comment with only what it adds.

## Keep the product out

An issue or a comment is public, and the product you work on may be private or belong to someone else. Before you hand the text over, check each name, id, link, path, date, number, quote and business detail in it. Keep only what comes from Rulark itself, such as tool names, parameters and generic error text. Replace the rest with an invented shop: SHOP-005, "refunds take 5 days". Leave out the names of people, companies, spaces, products, Areas and repositories, the text of any Rule or question, and links to this session. Then read it as a stranger would, and check that what is left does not point to the product when put together. If the request makes no sense without a private detail, do not write it; tell the person why.

A flaw that shows someone data they should not see, or lets them skip a role, does not go in a public issue. Tell the person, and give them https://github.com/BetoFrega/rulark/security/advisories/new to report it privately.

## Hand it over

The person submits it, so you never publish. Say in one or two sentences what the request asks for, that it will be public under their GitHub account, and that nothing about their product is in it. Then give them:

- **For an issue:** a named link that opens it filled in, so they read the text on GitHub before submitting: `https://github.com/BetoFrega/rulark/issues/new?title=<title>&body=<body>`. Percent-encode both with a tool, not by hand, and keep the body under 2,000 characters, because GitHub refuses a URL that is too long.
- **For a comment:** the link of the issue and the text to paste.

Until they say they submitted it, report it as drafted, not as filed.
