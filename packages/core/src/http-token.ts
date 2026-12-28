const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

export function isHttpToken(value: string): boolean {
  return TOKEN.test(value);
}
