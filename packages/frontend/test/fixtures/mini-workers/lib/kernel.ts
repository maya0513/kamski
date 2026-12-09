import { hostname } from "node:os";

export const marker: string = `node-os:${hostname()}`;
