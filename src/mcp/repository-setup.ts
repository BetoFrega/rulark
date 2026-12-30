import type { Product } from "../core/products";

const start = "<!-- rulark:start -->";
const end = "<!-- rulark:end -->";

// The text a repository's AGENTS.md carries. Each line is a behavior an approved Rule asks of an agent, with or without
// Rulark's plugin, so it names tools and not skills.
function block(products: Product[], mcpUrl: string): string {
  const named = products.map((p) => `${p.name} (prefix ${p.prefix})`).join(", ");
  return `${start}
## Product rules

This repository's product rules are in Rulark, at ${mcpUrl} (MCP). Product: ${named}.

- Before changing behavior, read the Rules of each Area you are about to change, approved and pending (\`list_areas\`, \`list_rules\`, \`get_rule\`). Build only the approved version. Build the pending version of a Rule never approved only when the person asks for it.
- When no Rule decides a behavior that someone who uses or sells the product would notice and could reasonably want otherwise, ask the person. Store their answer as a pending Rule (\`create_rule\`). When they cannot answer, store it as a pending Rule and record the open choice on it (\`question_version\`).
- When you finish a pull request, list for the person, each with its link, the Rule versions the change implements that nobody approved yet, and apart from them the pending Rules that describe other behavior in the change. Say when none wait.
- When you cannot reach Rulark, say so. Do not guess what the Rules say.
${end}`;
}

// What the agent does with the block. The agent writes the files: Rulark cannot reach the person's repository.
export function repositorySetup(products: Product[], mcpUrl: string): { block: string; instructions: string } {
  return {
    block: block(products, mcpUrl),
    instructions: `To set up or update the repository:
1. Put the block in AGENTS.md at the repository's root, creating the file if there is none. When AGENTS.md has a block between ${start} and ${end}, replace only that block: change nothing outside it and add no second one.
2. When a CLAUDE.md (at the root or in .claude/) would keep Claude Code from reading AGENTS.md, add an import of AGENTS.md to it: the line @AGENTS.md, or @../AGENTS.md in .claude/CLAUDE.md. Leave a CLAUDE.md that already imports it or links to it, and create none.
3. Show the person the change as a diff, and write it only after they say yes.

To remove Rulark from the repository, delete the block from AGENTS.md and change nothing else, after the person has seen the change and said yes.`,
  };
}
