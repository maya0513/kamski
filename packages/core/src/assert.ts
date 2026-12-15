export function assertPositiveInteger(subject: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${subject} must be a positive integer`);
  }
}
