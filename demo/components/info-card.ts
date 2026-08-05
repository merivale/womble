// Shows: call-site children — content authored by whoever writes the tag,
// projected in whole, including any island nested inside it.

import { define, html, type InferAttributes, type Schema } from "womble";

export const INFO_CARD = "info-card";

const attributes = { heading: "" } satisfies Schema;

export type InfoCardAttributes = InferAttributes<typeof attributes>;

export const defineInfoCard = (): Promise<void> =>
  define(INFO_CARD, {
    attributes,
    // `children` is opaque: interpolating it is the only thing to do with one,
    // and it is `null` for a tag with no call-site content — which renders
    // nothing, the same convention a conditional nested result follows.
    render: ({ heading }, { children }) =>
      html`
        <section class="card">
          <h3 class="card-heading">${heading}</h3>
          <div class="card-body">${children}</div>
        </section>
      `,
  });
