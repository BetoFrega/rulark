import { SinglePage } from "./layout";

export function AccountPage({ login, blocked }: { login: string; blocked?: boolean }) {
  return (
    <SinglePage title="Your data">
      <p class="soft">Signed in as {login}.</p>
      <p>A JSON file with your profile, sign-ins, agents, spaces, roles and what you did in each space under your current GitHub login.</p>
      <p>
        <a href="/account/data.json">Download my data</a>
      </p>
      <p>
        <a href="/account/delete">Delete my account</a>
      </p>
      {!blocked && (
        <p>
          <a href="/">All Rules</a>
        </p>
      )}
    </SinglePage>
  );
}
