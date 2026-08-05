// Shows: context — reading an ancestor island's state, and commanding it. A
// child can't be handed a function (nothing but strings crosses an attribute),
// so what crosses instead is the *name* of one of the ancestor's own actions.

import {
  type ActionArgs,
  define,
  html,
  type InferAttributes,
  type RenderArgs,
  type Schema,
} from "womble";
import { TASK_BOARD } from "./task-board.ts";

export const TASK_ITEM = "task-item";

// `taskid` and `label`, not `id` and `title`: a state field becomes a property
// on the element, and both of those are already the browser's. Womble would
// report the collision and skip the accessor rather than overwrite it.
const attributes = {
  taskid: 0,
  label: "",
  done: false,
} satisfies Schema;

export type TaskItemAttributes = InferAttributes<typeof attributes>;

export const defineTaskItem = (): Promise<void> =>
  define(TASK_ITEM, {
    attributes,
    ancestors: [TASK_BOARD],
    // `args.ancestors.get()` resolves to the *nearest* ancestor with that tag
    // name, or `undefined` — the same "handle the absence" convention
    // `args.children` has. It re-resolves on every render, and this component
    // re-renders whenever that ancestor commits.
    render: (
      { label, done }: TaskItemAttributes,
      { ancestors }: RenderArgs,
    ) => {
      const owner = ancestors.get(TASK_BOARD)?.owner as
        { avatar: string } | undefined;
      return html`
        <div class="${done ? "task task-done" : "task"}">
          <button type="button" class="task-check" on-click="flip" aria-label="Toggle">
            ${done ? "✓" : ""}
          </button>
          <span class="task-label">${label}</span>
          <span class="task-owner">${owner?.avatar ?? ""}</span>
          <button
            type="button"
            class="task-drop"
            on-click="dismiss"
            aria-label="Remove"
          >
            ✕
          </button>
        </div>
      `;
    },
    actions: {
      // There is deliberately no way to write an ancestor's state directly:
      // every change is traceable to one of its named actions.
      flip: ({ taskid }: TaskItemAttributes, { ancestors }: ActionArgs) => {
        ancestors.get(TASK_BOARD)?.toggleDone({ taskid });
        return undefined;
      },
      dismiss: ({ taskid }: TaskItemAttributes, { ancestors }: ActionArgs) => {
        ancestors.get(TASK_BOARD)?.discardTask({ taskid });
        return undefined;
      },
    },
  });
