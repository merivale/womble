// The little that a render has to know about where it is: which component is
// rendering (so a report can name it), how many `args.children` holes it has
// asked for, and — on the server, where there is no tree to walk — the islands
// it is currently inside.

export type AncestorFrame = {
  tag: string;
  attributes: Record<string, unknown>;
};

let owner: string | null = null;
let childrenHoles = 0;
const stack: AncestorFrame[] = [];

export const ownerTag = (): string | null => owner;

export const countChildrenHole = (): void => {
  childrenHoles += 1;
};

/**
 * Runs a component's render, reporting what it asked for that only the caller
 * can judge.
 *
 * Module-level rather than passed down because a render is a plain function the
 * author wrote: there is no parameter to thread an owner through without it
 * appearing in the signature they write. Saved and restored around the call, so
 * a nested island's render leaves the outer one's context exactly as it found
 * it — the count is read before the restore, which is what makes it the inner
 * render's own and not the outer's.
 */
export const inRender = <T>(
  tag: string,
  frame: AncestorFrame | null,
  body: () => T,
): { value: T; childrenHoles: number } => {
  const outerOwner = owner,
    outerHoles = childrenHoles;
  owner = tag;
  childrenHoles = 0;
  if (frame) stack.push(frame);
  try {
    return { value: body(), childrenHoles };
  } finally {
    if (frame) stack.pop();
    owner = outerOwner;
    childrenHoles = outerHoles;
  }
};

/**
 * The nearest enclosing island with this tag, never the frame asking.
 *
 * A stack, because the server has no tree to walk: on the browser an ancestor
 * is found by walking up from the element, and here the only record of where a
 * render is happening is the renders it is happening inside. Skips the last
 * frame — that is the component asking, and a component is not its own
 * ancestor.
 */
export const ancestorFrame = (tag: string): AncestorFrame | undefined => {
  for (let index = stack.length - 2; index >= 0; index -= 1) {
    if (stack[index].tag === tag) return stack[index];
  }
  return undefined;
};

// While a batch of definitions is registering, an element that upgrades waits
// rather than hydrating: nothing may hydrate until every tag the page needs is
// registered, and then they go in document order.
let waiting: Element[] | null = null;

export const deferring = (): boolean => waiting !== null;

export const defer = (element: Element): void => {
  waiting!.push(element);
};

export const collectDeferred = (body: () => void): Element[] => {
  waiting = [];
  const collected = waiting;
  try {
    body();
  } finally {
    waiting = null;
  }
  return collected;
};
