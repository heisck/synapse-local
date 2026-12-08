/** A stack with Push and Pop: the catalogue's own example, shared by the widget tests. */
export const STACK_SPEC = {
  root: "main",
  elements: {
    main: { type: "Card", props: { title: "Stack" }, children: ["view", "push", "pop"] },
    view: { type: "ArrayView", props: { items: { $state: "/stack" }, layout: "stack", pointers: [{ index: -1, label: "top" }] } },
    push: { type: "Button", props: { label: "Push 4" }, on: { press: { action: "pushState", params: { statePath: "/stack", value: 4 } } } },
    pop: { type: "Button", props: { label: "Pop" }, on: { press: { action: "popState", params: { statePath: "/stack" } } } },
  },
  state: { stack: [1, 2, 3] },
};
