// Shows: a component reading an external store through `sources`, an object
// field travelling as JSON, config state reflecting to its attribute, an async
// action of the component's own (`args.pending` / `args.errors`), and a store's
// shared `pending` / `errors` beside them.

import {
  type ActionArgs,
  type CustomElement,
  define,
  definition,
  html,
  type InferAttributes,
  type RenderArgs,
  type Schema,
} from "womble";
import { board, type Task } from "./board-store.ts";

export const TASK_BOARD = "task-board";

export const ADD_LATENCY_MS = 300;

// `owner` is an object field — a fixed set of primitive keys, so it travels as
// JSON, reflects like any other config field, and its declaration doubles as
// the default each key falls back to. The tasks themselves are the store's
// business: an array is not a field, and the checker says so.
const attributes = {
  filter: "all",
  owner: { name: "nobody", avatar: "👤" },
} satisfies Schema;

export type TaskBoardAttributes = InferAttributes<typeof attributes>;

const render = (
  { filter, owner }: TaskBoardAttributes,
  { pending, errors }: RenderArgs,
) => {
  const tasks = board.get("tasks");
  const saved = board.get("saved");
  const flaky = board.get("flaky");
  const visible = visibleTasks(tasks, filter);
  return html`
    <div class="board">
      <p class="board-owner">
        ${owner.avatar} ${owner.name}'s board — ${
          tasks.filter((task) => !task.done).length
        } still open
      </p>

      <div class="board-filters">
        ${FILTERS.map(
          ([name, caption]) =>
            html`
            <button
              type="button"
              class="${filter === name ? "chip chip-on" : "chip"}"
              data-filter="${name}"
              on-click="setFilter"
            >
              ${caption}
            </button>
          `,
        )}
      </div>

      <div class="task-list">
        ${visible.map(
          (task) =>
            html`
            <task-item taskid="${task.id}" label="${task.title}" done="${
              task.done
            }" />
          `,
        )}
      </div>
      ${
        visible.length === 0
          ? html`
          <p class="empty">Nothing here.</p>
        `
          : null
      }

      <form class="board-add" on-submit="add">
        <input name="title" type="text" placeholder="New task" autocomplete="off" />
        <button type="submit" disabled="${pending.has("add")}">${
          pending.has("add") ? "Adding…" : "Add"
        }</button>
      </form>
      ${
        errors.has("add")
          ? html`
          <p class="notice notice-bad">${messageOf(errors.get("add"))}</p>
        `
          : null
      }

      <div class="board-sync">
        <button type="button" on-click="saveBoard" disabled="${board.pending.has(
          "save",
        )}">
          ${
            board.pending.has("save")
              ? "Saving…"
              : saved
                ? "Saved"
                : "Save board"
          }
        </button>
        <label class="board-flaky">
          <input type="checkbox" .checked="${flaky}" on-change="setFlaky" />
          Simulate a failing server
        </label>
      </div>
      ${
        board.errors.has("save")
          ? html`
          <p class="notice notice-bad">${messageOf(
            board.errors.get("save"),
          )}</p>
        `
          : null
      }
    </div>
  `;
};

const actions = {
  // `element` is the button carrying the matching `on-click`, so which filter
  // was asked for is read off it — no payload, exactly as a native listener
  // reads `event.target.value`.
  setFilter: (_state: TaskBoardAttributes, { element }: ActionArgs) => ({
    filter: element.dataset.filter ?? "all",
  }),

  // Async and side-effecting at once: this component tracks the request in
  // `args.pending`, and the result lands in the store rather than in its own
  // state. The re-render that shows the new task comes from `sources`.
  add: async (_state: TaskBoardAttributes, { event }: ActionArgs) => {
    event?.preventDefault();
    const form = event?.target as HTMLFormElement;
    const field = form.elements.namedItem("title") as HTMLInputElement;
    const title = field.value.trim();
    form.reset();
    if (title === "") throw new Error("A task needs a title.");
    if (board.get("tasks").some((task) => task.title === title)) {
      throw new Error(`"${title}" is already on the board.`);
    }
    await delay(ADD_LATENCY_MS);
    board.dispatch("append", { title });
    return undefined;
  },

  saveBoard: () => {
    board.dispatch("save");
    return undefined;
  },

  setFlaky: (_state: TaskBoardAttributes, { event }: ActionArgs) => {
    board.dispatch("setFlaky", {
      flaky: (event?.target as HTMLInputElement).checked,
    });
    return undefined;
  },

  // Reached only through a descendant's `args.ancestors` — see <task-item>.
  // The parameters are declared, so they arrive parsed whichever route
  // triggered the action; `event` is null for a method call.
  toggleDone: {
    params: { taskid: 0 },
    run: (_attributes: TaskBoardAttributes, { params }: TaskArgs) => {
      board.dispatch("toggle", { id: params.taskid as number });
      return undefined;
    },
  },
  discardTask: {
    params: { taskid: 0 },
    run: (_attributes: TaskBoardAttributes, { params }: TaskArgs) => {
      board.dispatch("discard", { id: params.taskid as number });
      return undefined;
    },
  },
};

// Annotated rather than inferred, because this `actions` map is a standalone
// const: `define()` infers a parameter's type from the `params` beside it only
// when the map is written at the call site.
type TaskArgs = ActionArgs<Record<string, unknown>>;

const taskBoard = definition({
  attributes,
  sources: [board],
  render,
  actions,
});

export const defineTaskBoard = (): Promise<void> =>
  define(TASK_BOARD, taskBoard);

// The one augmentation that makes this component typed everywhere the browser
// already knows about tag names: `document.querySelector("task-board")`, and
// `<task-item>`'s own `ancestors.get("task-board")`.
declare global {
  interface HTMLElementTagNameMap {
    "task-board": CustomElement<typeof taskBoard>;
  }
}

const FILTERS: readonly (readonly [string, string])[] = [
  ["all", "All"],
  ["active", "Active"],
  ["done", "Done"],
];

const visibleTasks = (tasks: readonly Task[], filter: string): Task[] =>
  tasks.filter((task) =>
    filter === "active" ? !task.done : filter === "done" ? task.done : true,
  );

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
