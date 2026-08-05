import { html, withStores } from "womble";
import { board, type Task } from "../components/board-store.ts";
import { layout, section } from "./layout.ts";

export const INITIAL_TASKS: readonly Task[] = [
  { id: 1, title: "Review pull request", done: false },
  { id: 2, title: "Write release notes", done: false },
  { id: 3, title: "Deploy to staging", done: true },
];

const owner = { name: "Ada", avatar: "🦉" };
const reviewer = { name: "Grace", avatar: "🐝" };

/**
 * A module-level store is process-global on a server, so one request's tasks
 * would otherwise be every request's tasks. `withStores` gives this render its
 * own scope; the seed it holds is what `storeSeeds()` writes into the page for
 * the browser to adopt. Note that `render` must be synchronous — the scope is
 * a stack unwound in a `finally`.
 */
export const boardPage = (tasks: readonly Task[] = INITIAL_TASKS): string =>
  withStores([board.seed({ tasks: [...tasks] })], () =>
    String(
      layout({
        path: "/board",
        body: html`
            ${section({
              title: "One store, two boards",
              note: html`
                The tasks are a list, so they are not a prop: no attribute in HTML carries one.
                They live in a store, and each board subscribes with <code>sources</code> — a
                notification re-renders the component without committing anything to its own
                state. Both boards below read the same store, so a change in one appears in the
                other; what is <em>not</em> shared is each board's own <code>filter</code> and
                <code>owner</code>, which are ordinary config state on the element.
              `,
              body: html`
                <task-board filter="all" owner="${owner}" />
              `,
            })} ${section({
              title: "Context, and an async action",
              note: html`
                Each row is its own island. A function can't cross an attribute boundary, so
                what crosses instead is the name of one of the board's actions: the row declares
                <code>context: ["task-board"]</code>, reads the nearest such ancestor, and
                dispatches to it. Adding a task is async — the button says <em>Adding…</em>
                from <code>args.pending</code>, and a duplicate or empty title rejects into
                <code>args.errors</code>. Saving is async too, but on the <em>store</em>, so its
                <code>pending</code> and <code>errors</code> are shared by every board on the
                page.
              `,
              body: html`
                <task-board filter="done" owner="${reviewer}" />
              `,
            })} ${section({
              title: "What crossed the wire",
              note: html`
                The board's <code>owner</code> is an object field, so it travels as JSON in a
                single attribute and reflects back in the schema's key order — server markup
                and browser reflection are byte-identical. The task list travels separately, in
                the <code>&lt;script type="application/json"&gt;</code> that <code
                >storeSeeds()</code> put in the head. View source and both are there.
              `,
              body: html`
                <p class="note">Seeded for this request: ${
                  tasks.length
                } tasks.</p>
              `,
            })}
          `,
      }),
    ),
  );
