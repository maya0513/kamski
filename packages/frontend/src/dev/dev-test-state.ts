export interface DevTestState {
  broadcasts: number;
  building: boolean;
  builds: number;
  dirty: boolean;
  watchBatches: number;
  watchFailures: number;
}

const serverStates = new WeakMap<object, DevTestState>(),
  contextStates = new WeakMap<object, DevTestState>();

export function createDevTestState(): DevTestState {
  return {
    broadcasts: 0,
    building: false,
    builds: 0,
    dirty: false,
    watchBatches: 0,
    watchFailures: 0,
  };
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

export function noteDevBuild(context: object): void {
  const state = contextStates.get(context);
  if (state !== undefined) {
    state.builds += 1;
  }
}
