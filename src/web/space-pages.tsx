import type { Child } from "hono/jsx";
import { SinglePage } from "./layout";
import { TextInput } from "./product-pages";

// notice: what the person has to read before creating, on the instances that say something. plan: what the instance says about
// the space this person would create.
export function NewSpacePage({ notice, plan, refused }: { notice?: Child; plan?: string; refused?: { typed: string; text: string } }) {
  return (
    <SinglePage title="New space">
      <p>A space holds the products and Rules of one team. You start as its only member, with every role.</p>
      {notice}
      {plan && <p>{plan}</p>}
      <form class="fields" method="post" action="/spaces" data-once>
        <TextInput id="space-name" name="name" label="Name of the space" value={refused?.typed} error={refused?.text} />
        <div class="send">
          <button type="submit" class="button main">
            Create the space
          </button>
        </div>
      </form>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}
