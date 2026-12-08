import type { StateStore } from "@json-render/core";

type Params = Record<string, unknown> | undefined;

const listAt = (store: StateStore, path: unknown) => (typeof path === "string" && Array.isArray(store.get(path)) ? (store.get(path) as unknown[]) : null);

/**
 * The catalogue's own actions (json-render's setState/pushState/removeState are built in). They run against the box's
 * store; bad params are ignored with a warning rather than throwing inside a click handler.
 */
export function createWidgetActionHandlers(store: StateStore, tellTutor: (message: string) => void) {
  const warn = (action: string, params: Params) => console.warn("[Widget] action ignored: bad params", { action, params });
  return {
    popState: (params: Params) => {
      const list = listAt(store, params?.statePath);
      if (list) store.set(params!.statePath as string, list.slice(0, -1));
      else warn("popState", params);
    },
    shiftState: (params: Params) => {
      const list = listAt(store, params?.statePath);
      if (list) store.set(params!.statePath as string, list.slice(1));
      else warn("shiftState", params);
    },
    incrementState: (params: Params) => {
      const path = params?.statePath;
      const by = typeof params?.by === "number" ? params.by : 1;
      const current = typeof path === "string" ? store.get(path) ?? 0 : null;
      if (typeof current === "number") store.set(path as string, current + by);
      else warn("incrementState", params);
    },
    tell_tutor: (params: Params) => {
      if (typeof params?.message === "string" && params.message.trim()) tellTutor(params.message.trim());
      else warn("tell_tutor", params);
    },
  };
}
