import type { Child } from "hono/jsx";
import { productLabel } from "../core/products";
import type { MemberList } from "../core/spaces";
import { FrozenNotice } from "./deletion-pages";
import { Document, Icon, TopBar, type Viewer } from "./layout";
import { noFilter } from "./rule-index";

export type SettingsViewer = Pick<Viewer, "login" | "canSignOut" | "spaces" | "preferences">;

// The space of a Settings page, as the person who reads it sees it.
export type SettingsSpace = Pick<MemberList, "id" | "space" | "products" | "administers" | "deletesAt">;

// The outcome of what the person just did, on the page where they did it.
export interface SettingsNotice {
  text: string;
  refused?: true;
}

export const settingsPath = {
  members: (space: number) => `/settings/members?space=${space}`,
  space: (space: number) => `/settings/space?space=${space}`,
  register: (space: number) => `/settings/new-product?space=${space}`,
  product: (prefix: string) => `/settings/products/${prefix}`,
};

// current: the address of this page in the navigation.
export function SettingsLayout({ title, viewer, space, current, children }: { title: string; viewer: SettingsViewer; space: SettingsSpace; current: string; children: Child }) {
  const link = (href: string, label: string, extra?: string) => (
    <a href={href} class={extra} aria-current={href === current ? "page" : undefined}>
      {label}
    </a>
  );
  return (
    <Document title={`${title} · Settings`} preferences={viewer.preferences}>
      <div class="app">
        <a class="skip" href="#content">
          Skip to the page
        </a>
        <TopBar viewer={viewer} filter={noFilter} space={space.id} here />
        <div class="admin">
          <nav class="side" aria-label="Settings">
            <ul>
              <li>{link("/", "Rules")}</li>
            </ul>
            <h2>{space.space}</h2>
            <ul>
              <li>{link(settingsPath.members(space.id), "Members and invites")}</li>
              <li>{link(settingsPath.space(space.id), "Space")}</li>
            </ul>
            <h2>Products</h2>
            <ul>
              {space.products.map((product) => (
                <li>{link(settingsPath.product(product.prefix), productLabel(product, space.products))}</li>
              ))}
            </ul>
            {space.administers && link(settingsPath.register(space.id), "Register a product", "register-link")}
          </nav>
          <main class="content" id="content" tabindex={-1}>
            <div class="page">
              {space.deletesAt && <FrozenNotice space={space.id} deletesAt={space.deletesAt} />}
              {children}
            </div>
          </main>
        </div>
      </div>
    </Document>
  );
}

// url: what the address becomes, so that reloading the page does not show the outcome again.
export function Outcome({ notice, url }: { notice: SettingsNotice; url: string }) {
  return (
    <div class={notice.refused ? "message refused" : "message"} role="status" tabindex={-1} autofocus data-url={url}>
      <Icon name={notice.refused ? "refused" : "done"} />
      <p>{notice.text}</p>
    </div>
  );
}
