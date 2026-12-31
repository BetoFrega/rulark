# See what is built

Each approved Rule can show three marks. They are independent, and each links to what shows it on GitHub.

| Mark | It means |
| --- | --- |
| **Merged** | A pull request merged into the main branch names the Rule and version. |
| **Deployed** | The merged code is in the latest successful production deployment. |
| **Tested** | At least one test names the Rule and version, and every such test passed on the latest run of the main branch. |

A mark that holds for an older version than the approved one shows as **Outdated**.

The marks need a Rulark that requires sign-in, not a local one, and a repository connected to the product:

1. In **Settings**, open the product and connect its repository, or ask your agent.
2. Add the job that sends the status, and record production deployments on GitHub. The README gives [the job and the test tools](../../../README.md#connecting-a-repository).

A Rule with no mark is not proof that the code lacks it: it can mean that no pull request or test named it.
