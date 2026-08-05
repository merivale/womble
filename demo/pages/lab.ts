import { html } from "womble";
import { layout, section } from "./layout.ts";

const ada = { name: "Ada", role: "platform", avatar: "🦉" };

/**
 * The page about the wire itself: what an attribute can carry, what happens
 * when it carries something unusable, and how a form control's attribute and
 * property differ.
 */
export const labPage = (): string =>
  String(
    layout({
      path: "/lab",
      body: html`
        ${section({
          title: "A schema is the default state",
          note: html`
            Every field is declared by the value it holds when its attribute is absent, so a
            field's type and its default can't disagree. The first badge is fully specified;
            the second writes nothing at all and gets every default; the third writes
            rubbish, gets the same defaults, and is <em>reported</em> — HTML's missing
            value default and invalid value default, which Womble copies rather than
            replacing. Nothing declines to render.
          `,
          body: html`
            <profile-badge person="${ada}" level="3" />
            <profile-badge />
            <profile-badge person="not actually json" level="lots" />
          `,
        })} ${section({
          title: "Booleans are boolean attributes",
          note: html`
            A boolean field is <code>&lt;details open&gt;</code>: it is there or it isn't,
            and its text is ignored — which is why the middle badge is compact despite
            saying <code>compact="false"</code>. Interpolate the attribute instead and a
            falsy hole drops it entirely. This is also why a config boolean has to default
            to <code>false</code>: absence is all a boolean attribute has to say false with.
          `,
          body: html`
            <profile-badge person="${ada}" compact />
            <profile-badge person="${ada}" compact="false" />
            <profile-badge person="${ada}" />
          `,
        })} ${section({
          title: "Form controls, controlled and not",
          note: html`
            An <code>&lt;input&gt;</code>'s <code>value</code> attribute is its default and
            its <code>value</code> property is what's in the field now; Womble keeps the
            split rather than papering over it. A leading dot binds the property, which is
            what a controlled input needs — paired with an action that writes what was
            typed back into state, so the two never drift. The tags are one delimited string
            field, the same shape <code>class</code> and <code>rel</code> use, because an
            array is not an attribute.
          `,
          body: html`
            <filter-panel query="" note="edit me freely" tags="design,ops" size="medium" />
          `,
        })} ${section({
          title: "A failure degrades and reports",
          note: html`
            Womble never throws a page down over one bad tag: an unusable attribute, a
            missing context ancestor, an effect that throws are all reported through <code
            >setLogger</code>'s sink and the library carries on. This demo installs a sink
            that collects them into a store (see <code>demo/client.ts</code>), so reports
            are visible in the page rather than only in the console. The badge above
            reported on the <em>server</em> — and, having fallen back, reflected the
            default into its attribute, so the browser had nothing left to complain about.
            The button writes a fresh one from a script.
          `,
          body: html`
            <report-console heading="Reported by Womble" />
            <p>
              <button type="button" id="break">
                Write an unusable attribute from a script
              </button>
            </p>
            <p class="note">
              A context consumer with no matching ancestor reports too, at hydration —
              this <task-item taskid="99" label="A row with no board above it" /> is one.
            </p>
          `,
        })}
      `,
    }),
  );
