# Write and approve Rules

## Write

Tell your agent how the product behaves, or should. For example:

> Store this as a Rule of SHOP, Area Refunds: a customer can cancel a refund until it is sent.

A good Rule:

- is one sentence that you can check as "the product does this or not";
- says one behavior. If you could approve half of it, it is two Rules;
- has examples in Given / When / Then form for the normal case and the cases a reader could get wrong;
- has a reason, when you know why it exists.

With the [Claude Code plugin](../../../README.md#claude-code-plugin), the agent has each draft reviewed before it stores it. The plugin connects to Rulark Cloud only.

## Approve

Open the Rule's link and press **Approve**. Only a person presses it. The list of Rules shows what waits under **Waiting for approval**.

Not ready to approve? Change it through your agent, ask a question on it, or mark it for refinement. A marked Rule cannot be approved until the mark is removed.

## Change an approved Rule

Ask your agent to change it, and say why:

> Change SHOP-001 to 3 days: the new payment provider is faster.

The approved version stays in effect. The Rule's page shows what changed, as marked differences, as before and after, or as only the new version. Approve it there.

Approved by mistake? On the Rule's page you can withdraw the approval with a reason. Once the version is Merged, you cannot. A product's settings can allow it at any time, or only until someone takes the version to build.
