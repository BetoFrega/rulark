import type { Agent } from "../core/account";
import { Icon, SinglePage, Time } from "./layout";

export function AccountPage({ login, agents, disconnected }: { login: string; agents: Agent[]; disconnected?: string }) {
  return (
    <SinglePage title="Your data and agents">
      {disconnected !== undefined && (
        <div class="message" role="status" tabindex={-1} autofocus data-url="/account">
          <Icon name="done" />
          <p>{disconnected} is disconnected.</p>
        </div>
      )}
      <p class="soft">Signed in as {login}.</p>
      <h2>Agents</h2>
      {agents.length === 0 ? (
        <p>No agent is connected.</p>
      ) : (
        <ul class="agents">
          {agents.map((agent) => (
            <li>
              <form method="post" action={`/account/agents/${encodeURIComponent(agent.clientId)}/disconnect`}>
                <p>
                  <b>{agent.name}</b>
                  {agent.allowedAt && (
                    <>
                      , allowed on <Time at={agent.allowedAt} />
                    </>
                  )}
                </p>
                <button type="submit" class="button small" aria-label={`Disconnect ${agent.name}${agent.allowedAt ? `, allowed on ${agent.allowedAt.toISOString().slice(0, 16).replace("T", " ")} UTC` : ""}`}>
                  Disconnect
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <h2>Your data</h2>
      <p>A JSON file with your profile, sign-ins, agents, spaces, roles and what you did in each space under your current GitHub login.</p>
      <p>
        <a href="/account/data.json">
          Download my data
        </a>
      </p>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}
