// The Workers project loads the suite through this one file, so the runtime and
// module setup are paid once instead of once per test file (ADR 0002, section 6).
// Add each new *.test.ts file here; test/workers-entry.node-test.ts fails if one is missing.
import "./rules.test";
import "./questions-and-places.test";
import "./deltas.test";
import "./derived-rules.test";
import "./docs.test";
import "./mcp.test";
import "./web.test";
import "./example-diff.test";
import "./sign-in.test";
import "./status-evidence.test";
import "./products.test";
import "./settings.test";
import "./spaces.test";
import "./roles.test";
import "./encryption.test";
import "./master-key.test";
import "./invites.test";
import "./account.test";
import "./member-limit.test";
import "./approval-withdrawal.test";
import "./withdrawal-limit.test";
import "./expired-records.test";
import "./create-spaces.test";
import "./product-access.test";
import "./delete-space.test";
import "./waitlist.test";
import "./person-limit.test";
import "./refusals.test";
import "./citations.test";
