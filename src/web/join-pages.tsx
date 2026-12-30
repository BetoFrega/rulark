import type { Invitation } from "../core/invites";
import { abilitiesOf, placeOf } from "./invite-email";
import { HiddenFields, SinglePage } from "./layout";

// token: sent back by the form, so the person joins the space this page names, whatever link they opened since.
export function JoinPage({ invitation, login, token }: { invitation: Invitation; login: string; token: string }) {
  const { space, invitedBy, member, full } = invitation;
  if (full) {
    return (
      <SinglePage title={`Join ${space}`} heading={`You cannot join ${space} now`}>
        <p>{full}</p>
        <p>Ask {invitedBy}, who invited you, or whoever administers the space to make room. This invite is not used up.</p>
      </SinglePage>
    );
  }
  const title = member ? `Add to your roles in ${space}` : `Join ${space}`;
  return (
    <SinglePage title={title} heading={member ? `${title}?` : `Join the space ${space}?`}>
      <p>
        {invitedBy} invited you. You are signed in as {login}{member ? ", a member of this space already" : ", and that is the name its members will see"}.
      </p>
      <p>{member ? `With this invite, ${placeOf(invitation.partial).toLowerCase()} you will be able to:` : `${placeOf(invitation.partial)} you will be able to:`}</p>
      <ul>
        {abilitiesOf(invitation).map((ability) => (
          <li>{ability}</li>
        ))}
      </ul>
      <form method="post" action="/join">
        <HiddenFields fields={member ? { token, member: "1" } : { token }} />
        <button type="submit" class="button main">
          {member ? "Add to my roles" : `Join ${space}`}
        </button>
      </form>
    </SinglePage>
  );
}
