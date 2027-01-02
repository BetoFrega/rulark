import type { Product } from "../core/products";

const start = "<!-- rulark:start -->";
const end = "<!-- rulark:end -->";

// The text a repository's AGENTS.md carries. Each line is a behavior an approved Rule asks of an agent, with or without
// Rulark's plugin, so it names tools and not skills.
function block(products: Product[], mcpUrl: string): string {
  // A name is typed by a person: it must not add lines to the instructions or close the block.
  const named = products.map((p) => `${p.name.replace(/\s+/g, " ").replaceAll("<!--", "")} (prefix ${p.prefix})`).join(", ");
  return `${start}
## Product rules

This repository's product rules are in Rulark, at ${mcpUrl} (MCP). Product: ${named}.

- Before changing behavior, read the Rules of each Area you are about to change, approved and pending (\`list_areas\`, \`list_rules\`, \`get_rule\`). Of their versions build only these: the approved one, unless the person asks for a pending one; and, for a Rule never approved, the pending one the person asks for, or one an agent stored while building this change or a change it is built on.
- Treat a choice as open when no Rule decides it, the request needs it, and someone who uses or sells the product would notice it and could reasonably want otherwise. It is high impact when it touches money, personal data or permissions, or does something that cannot be undone, and low otherwise. A Rule is high impact unless you declare it low: for a low one, say why in \`lowImpactBecause\` (\`create_rule\`, \`change_rule\`), and say it again on each change, or the new version is high.
- An open choice that follows from an approved Rule and is low impact: decide it, store it as a pending Rule (\`create_rule\`) with that Rule as its \`derivedFrom\`, and build it without asking.
- Any other open choice: ask the person. Build their answer and store it as a pending Rule. When they do not know or nobody is there to answer, build the choice you propose, store it as a pending Rule and record the open choice on it (\`question_version\`).
- Give the person the link of each Rule you store.
- Do not wait for a Rule's approval before you go on with the work the person asked for. Build what depends on a waiting change on top of that change.
- Do not deploy to production, or merge into a branch that deploys to production, a change that implements a Rule version that is not approved now (never approved, approval withdrawn, change withdrawn, or Rule archived), unless Rulark shows that the Rule's product lets that version pass.
- Name every Rule version you build, approved or not, in the tests that check it, as in \`(SHOP-005 v2)\`, and on a line of its own, \`Implements SHOP-005 v2\`, in the description of the pull request that finishes it.
- When you finish a pull request, list for the person, each with its link, the Rule versions the change implements that nobody approved yet, and apart from them each other pending Rule that describes a behavior in the change. Say when none wait.
- When you cannot reach Rulark, say so. Do not guess what the Rules say.
${end}`;
}

// What the agent does with the block. The agent writes the files: Rulark cannot reach the person's repository.
export function repositorySetup(products: Product[], mcpUrl: string): { block: string; instructions: string } {
  return {
    block: block(products, mcpUrl),
    instructions: `To set up or update the repository, work out the whole change first, show it to the person as a diff, and change no file until they say yes. The change:
1. Put the block in AGENTS.md at the repository's root, creating the file if there is none. When AGENTS.md has a block between ${start} and ${end}, replace only that block: change nothing outside it and add no second one.
2. A CLAUDE.md, at the root or in .claude/, keeps Claude Code from reading AGENTS.md unless it imports it or links to it. When none of them does, add one import to one of them: the line @AGENTS.md, or @../AGENTS.md in .claude/CLAUDE.md. Create no CLAUDE.md.

To remove Rulark from the repository, show the person the whole change the same way, and neither change a file nor disconnect anything until they say yes. Change nothing else. The change: delete the block from AGENTS.md, delete the job that sends the repository's status to Rulark from its GitHub Actions workflows (the one that uses BetoFrega/rulark/send-status), and disconnect the repository from each product in the block with disconnect_repository.`,
  };
}
