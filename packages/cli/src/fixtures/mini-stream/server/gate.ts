let releaseGate: () => void = () => {};
const gate = new Promise<void>((resolve) => {
  releaseGate = resolve;
});

export function waitForGate(): Promise<void> {
  return gate;
}

export function release(): void {
  releaseGate();
}
