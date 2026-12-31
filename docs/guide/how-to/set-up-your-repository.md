# Set up your repository

This makes any agent working in the repository read the Rules before it changes behavior, whether or not it has Rulark's plugin.

1. [Connect your agent](../get-started.md#2-connect-your-agent) to your Rulark.
2. In the repository, ask: "set up this repository for Rulark".
3. Read the diff the agent shows, and say yes.

The agent adds one marked block to `AGENTS.md`, creating the file if there is none. When a `CLAUDE.md` would keep Claude Code from reading `AGENTS.md`, it also adds an import. The block names your products and the address of your Rulark, and tells the agent to:

- read the Rules of each Area it is about to change, and build only the approved version (the pending one of a Rule never approved, only when you ask);
- ask you about a behavior that no Rule decides and that a user or buyer of the product would notice, and store your answer as a pending Rule, or the open question when you cannot answer;
- list for you, when it finishes a pull request, the Rules nobody approved yet;
- say so when it cannot reach Rulark, instead of guessing.

To update the block, ask again. To remove Rulark, ask the agent to remove it from the repository.

Commit the change, so that teammates' agents get it. Each teammate still connects their own agent.
