const nonces = new WeakMap<Request, string>();

export function nonceFor(request: Request): string {
  const existing = nonces.get(request);
  if (existing !== undefined) {
    return existing;
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  nonces.set(request, nonce);
  return nonce;
}
