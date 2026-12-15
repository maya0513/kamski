import { sep } from "node:path";

export function posixPath(path: string): string {
  return path.split(sep).join("/");
}

export function quotedPath(path: string): string {
  return JSON.stringify(posixPath(path));
}

export function fsUrl(path: string): string {
  return `/@fs/${posixPath(path).replace(/^\//u, "")}`;
}
