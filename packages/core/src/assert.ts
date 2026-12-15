export function assertPositiveInteger(subject: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${subject} must be a positive integer`);
  }
}
