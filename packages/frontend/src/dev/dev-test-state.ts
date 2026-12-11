export interface DevTestState {
  broadcasts: number;
  building: boolean;
  dirty: boolean;
  pollFailures: number;
  pollSkips: number;
  polls: number;
}

const serverStates = new WeakMap<object, DevTestState>(),
  contextStates = new WeakMap<object, DevTestState>();

export function createDevTestState(): DevTestState {
  return { broadcasts: 0, building: false, dirty: false, pollFailures: 0, pollSkips: 0, polls: 0 };
}

export function registerDevTestState(server: object, context: object, state: DevTestState): void {
  serverStates.set(server, state);
  contextStates.set(context, state);
}

export function devTestState(server: object): DevTestState {
  const state = serverStates.get(server);
  if (state === undefined) {
    throw new Error("dev test state is not registered for this server");
  }
  return state;
}

export function noteDevBroadcast(context: object): void {
  const state = contextStates.get(context);
  if (state !== undefined) {
    state.broadcasts += 1;
  }
}
