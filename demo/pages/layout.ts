// The page shell every route shares.
//
// `storeSeeds()` is the one part worth reading twice: a component's state
// travels to the browser as attributes, and a store has no element to write
// attributes on — so its seeded value crosses in an inert JSON script instead.
// It has to come before anything that reads it, hence its place in the head.

import { html, type HtmlResult, storeSeeds } from "womble";

export type Route = { href: string; caption: string; blurb: string };

export const ROUTES: readonly Route[] = [
  {
    href: "/",
    caption: "Overview",
    blurb: "State, actions, events, effects and children.",
  },
  {
    href: "/board",
    caption: "Board",
    blurb: "A store, context, and async actions.",
  },
  {
    href: "/lab",
    caption: "Wire lab",
    blurb: "Attributes, form controls and failure reports.",
  },
];

export const layout = ({
  path,
  body,
}: {
  path: string;
  body: HtmlResult;
}): HtmlResult =>
  html`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${titleFor(path)} · Womble demo</title>
        <link rel="stylesheet" href="/demo/styles.css" />
        ${storeSeeds()}
        <script type="module" defer src="/demo/client.js"></script>
      </head>
      <body>
        <header class="masthead">
          <div class="masthead-inner">
            <h1>Womble demo</h1>
            <p>
              Every section below is a server-rendered island that hydrates on its
              own. View source: the markup you get is the markup the components
              render.
            </p>
            <nav>${ROUTES.map((route) =>
              route.href === path
                ? html`
                  <a href="${route.href}" aria-current="page">${
                    route.caption
                  }</a>
                `
                : html`
                  <a href="${route.href}">${route.caption}</a>
                `,
            )}</nav>
          </div>
        </header>
        <main>${body}</main>
        <footer class="foot">
          <p>
            Each component is one file in <code>demo/components/</code>, and each is
            covered by a test in <code>demo/test/</code>.
          </p>
        </footer>
      </body>
    </html>
  `;

/** One section of a page: a heading, a line saying what it demonstrates, and the island itself. */
export const section = ({
  title,
  note,
  body,
}: {
  title: string;
  note: HtmlResult;
  body: HtmlResult;
}): HtmlResult =>
  html`
    <section>
      <h2>${title}</h2>
      <p class="note">${note}</p>
      ${body}
    </section>
  `;

const titleFor = (path: string): string =>
  ROUTES.find((route) => route.href === path)?.caption ?? "Not found";
