import { html } from "womble";
import { formatTime } from "../components/live-clock.ts";
import { layout, section } from "./layout.ts";

/**
 * The overview page. `now` is a parameter rather than a `new Date()` buried in
 * the markup, so a test can render this page and get the same bytes twice.
 */
export const homePage = (now: Date = new Date()): string =>
  String(
    layout({
      path: "/",
      body: html`
        ${section({
          title: "State, actions and announcements",
          note: html`
            Each counter owns its own <code>count</code>: the attribute says where to start,
            and from the first click the property is the truth — HTML's <code>&lt;input
              value&gt;</code> split. A committed action announces itself as a bubbling
            event, which is how the line underneath knows what moved. The button outside the
            island calls <code>element.increment()</code> directly; watch that line <em
            >not</em> change, because a programmatic change is silent, exactly as setting
            <code>.value</code> never fires <code>input</code>.
          `,
          body: html`
            <shift-summary />
            <p>
              <button type="button" id="round">
                Command the first counter from outside
              </button>
            </p>
          `,
        })} ${section({
          title: "Effects, and re-running one",
          note: html`
            The interval lives in an effect, which runs once after the first render and is
            cleaned up when the element leaves the page. Nothing re-runs an effect on its
            own — changing the rate is an action that asks for it by name with <code
            >rerun</code>, which lands after the action's own commit, so the new interval is
            built from the new rate.
          `,
          body: html`
            <live-clock now="${formatTime(now)}" rate="1000" />
          `,
        })} ${section({
          title: "Driving a child, and waiting on a promise",
          note: html`
            The form interpolates the rating's <code>value</code>, so it is driving the
            child rather than seeding it — and listens for <code>on-rate</code> so the two
            never drift. Sending is an async action: while its promise is in flight its name
            is in <code>args.pending</code>, and a rejection lands in <code
            >args.errors</code> under the same name. Send with no rating to see the failure
            path.
          `,
          body: html`
            <feedback-form />
            <p class="note">
              A read-only rating is the same component with one more attribute: <star-rating
                value="4"
                readonly
              /> — its action still runs and still announces, it just declines to commit.
            </p>
          `,
        })} ${section({
          title: "Call-site children",
          note: html`
            <code>info-card</code> has one state field and no idea what it wraps. Its body
            is whatever the call site wrote — including, in the first card, another
            island, which hydrates and re-renders entirely on its own.
          `,
          body: html`
            <info-card heading="An island inside someone else's content">
              <p>
                This paragraph and the counter below were written by the page, not by the
                card. The card projects them whole.
              </p>
              <stat-counter label="Widgets shipped" count="7" step="2" />
            </info-card>
            <info-card heading="Plain markup, same component">
              <p>No island here — just server-rendered HTML in the same slot.</p>
            </info-card>
          `,
        })} ${section({
          title: "Commanding a component from outside the tree",
          note: html`
            A component's actions are methods on its element, the way <code
            >&lt;dialog&gt;</code> has <code>showModal()</code>. The button below is
            ordinary page markup with no island around it, so it reaches the drawer the way
            any script would. Press <kbd>Escape</kbd> to close it — that listener is an
            effect, registered on the document and removed when the element disconnects.
          `,
          body: html`
            <p><button type="button" id="shortcuts">Open the drawer</button></p>
            <drawer-panel heading="Keyboard shortcuts">
              <p>
                There aren't any, really. This content is call-site children again — the
                drawer only decides whether to show it.
              </p>
            </drawer-panel>
          `,
        })}
      `,
    }),
  );
