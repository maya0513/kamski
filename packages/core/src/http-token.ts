const HTTP_TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

export function isHttpToken(value: string): boolean {
  return HTTP_TOKEN.test(value);
}
