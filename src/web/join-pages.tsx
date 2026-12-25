import type { Invitation } from "../core/invites";
import { abilitiesOf } from "./invite-email";
import { HiddenFields, SinglePage } from "./layout";

// token: sent back by the form, so the person joins the space this page names, whatever link they opened since.
export function JoinPage({ invitation, login, token }: { invitation: Invitation; login: string; token: string }) {
  const { space, invitedBy, roles } = invitation;
  return (
    <SinglePage title={`Join ${space}`} heading={`Join the space ${space}?`}>
      <p>
        {invitedBy} invited you. You are signed in as {login}, and that is the name its members will see.
      </p>
      <p>In this space you will be able to:</p>
      <ul>
        {abilitiesOf(roles).map((ability) => (
          <li>{ability}</li>
        ))}
      </ul>
      <form method="post" action="/join">
        <HiddenFields fields={{ token }} />
        <button type="submit" class="button main">
          Join {space}
        </button>
      </form>
    </SinglePage>
  );
}
