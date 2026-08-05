// Shows: driving a child island from a parent's state (and listening for what
// the child does about it), a controlled `<textarea>` through a property
// binding, and an async action tracked in `args.pending` / `args.errors`.

import { define, html, type InferAttributes, Live, type Schema } from "womble";

export const FEEDBACK_FORM = "feedback-form";

export const LATENCY_MS = 400;

const attributes = {
  score: 0,
  comment: Live(""),
  sent: false,
} satisfies Schema;

export type FeedbackFormAttributes = InferAttributes<typeof attributes>;

export const defineFeedbackForm = (): Promise<void> =>
  define(FEEDBACK_FORM, {
    attributes,
    // `value="${score}"` is interpolated, so this form asserts the rating on
    // every render — it is driving the child rather than seeding it. The
    // `on-rate` listener beside it is what keeps the two in step: without it
    // this form would eventually re-assert a stale score and snap the child
    // back, exactly as an uncontrolled React `<input>` does.
    render: ({ score, comment, sent }, { pending, errors }) =>
      html`
        <form class="feedback" on-submit="send">
          <star-rating value="${score}" on-rate="record" />
          <textarea
            class="feedback-comment"
            rows="3"
            placeholder="Anything else?"
            .value="${comment}"
            on-input="edit"
          ></textarea>
          <div class="feedback-actions">
            <button type="submit" disabled="${pending.has("send")}">${
              pending.has("send") ? "Sending…" : "Send feedback"
            }</button>
            <span class="feedback-echo">${
              score === 0 ? "No rating yet" : `${score} of 5`
            }${comment === "" ? "" : ", with a comment"}</span>
          </div>
          ${
            errors.has("send")
              ? html`
              <p class="notice notice-bad">${messageOf(errors.get("send"))}</p>
            `
              : null
          } ${
            sent
              ? html`
              <p class="notice notice-good">Thanks — that's been recorded.</p>
            `
              : null
          }
        </form>
      `,
    actions: {
      // The child announced; its own state is on its own properties.
      record: (_state, { element }) => ({
        score: (element as HTMLElement & { value: number }).value,
        sent: false,
      }),
      edit: (_state, { event }) => ({
        comment: (event?.target as HTMLTextAreaElement).value,
      }),
      // While this promise is in flight its name is in `args.pending` and the
      // component re-renders immediately; a rejection lands in `args.errors`
      // under the same name and is cleared the next time `send` is dispatched.
      send: async ({ score }, { event }) => {
        event?.preventDefault();
        if (score === 0) throw new Error("Pick a rating first.");
        await delay(LATENCY_MS);
        return { sent: true };
      },
    },
  });

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
