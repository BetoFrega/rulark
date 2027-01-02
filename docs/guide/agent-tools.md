# What an agent can do

An agent works through Rulark's MCP server, at `/mcp` of your Rulark. The tools describe their own parameters; this is what there is.

| To | Tools |
| --- | --- |
| Find products, Areas and Rules | `list_products`, `list_areas`, `list_rules`, `get_rule` |
| Show the person several Rules at once | `link_rules` |
| Write Rules | `create_rule`, `change_rule`, `withdraw_pending_change` |
| Question | `question_version`, `answer_question`, `list_open_questions` |
| Order and set aside | `set_priority`, `set_refinement`, `put_in_icebox`, `take_out_of_icebox`, `archive_rule`, `archive_rules`, `unarchive_rule` |
| Build | `list_deltas`, `take_delta`, `release_delta`, `record_pull_request` |
| Set up | `register_product`, `change_product`, `connect_repository`, `disconnect_repository`, `get_repository_setup` |

No tool approves a Rule, and none invites people or changes roles.

Every tool that changes something about a Rule takes `request`: whether you asked for that action (`asked`), it was a step to what you asked (`step`), or nothing you asked needed it (`unasked`).
