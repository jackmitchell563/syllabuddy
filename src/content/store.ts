/**
 * Page-side state. The background is the source of truth; this mirrors what it broadcasts.
 * Content scripts never read chrome.storage directly (it is closed to them on purpose: the API key lives there).
 */
import { useEffect, useState } from 'preact/hooks';
import { send, type Broadcast } from '../shared/messages';
import type { CourseState, Settings } from '../shared/types';

export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? (next as (p: T) => T)(state) : next;
      if (Object.is(value, state)) return;
      state = value;
      listeners.forEach((l) => l());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Re-renders the component when the selected slice changes (compared with Object.is). */
export function useStore<T, U>(store: Store<T>, select: (state: T) => U): U {
  const [value, setValue] = useState(() => select(store.get()));
  useEffect(() => {
    const update = () => setValue(() => select(store.get()));
    update();
    return store.subscribe(update);
  }, [store]);
  return value;
}

export interface AppState {
  /** null until the first reply from the background. */
  settings: Settings | null;
  /** Every course the background knows, by org unit id. */
  courses: Record<string, CourseState>;
}

export const app = createStore<AppState>({ settings: null, courses: {} });

export function setCourse(state: CourseState): void {
  app.set((s) => ({ ...s, courses: { ...s.courses, [state.ou]: state } }));
}

/** Loads settings and starts following the background's broadcasts. Call once per page. */
export async function connect(): Promise<Settings | null> {
  chrome.runtime.onMessage.addListener((msg: Broadcast) => {
    if (msg?.type === 'course.changed') setCourse(msg.state);
    else if (msg?.type === 'settings.changed') app.set((s) => ({ ...s, settings: msg.settings }));
  });
  const reply = await send({ type: 'settings.get' });
  if (!reply.ok) return null;
  app.set((s) => ({ ...s, settings: reply.data }));
  return reply.data;
}
