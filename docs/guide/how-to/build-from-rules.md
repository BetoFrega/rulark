# Build from approved Rules

A **Delta** is an approved change that nobody took to build yet.

Steps 3 and 4 are what the `rulark` [Claude Code plugin](../../../README.md#claude-code-plugin) tells an agent to do. Without it, ask for them. The plugin connects to Rulark Cloud only.

1. Ask your agent which Deltas of your product wait. They come with High priority first.
2. Tell it which one to build. It takes the Delta, so that nobody else builds it too.
3. The agent builds the approved version, and names the Rule and version in each test that checks it, as in `refunds take 3 days (SHOP-001 v2)`.
4. In the description of the pull request, on a line of its own: `Implements SHOP-001 v2`. The agent also records the pull request on the Delta.

To stop before it is built, have the agent release the Delta, with the reason.

To set how soon a Rule should be built, choose **High**, **Normal** or **Low** on its page, or ask your agent.
