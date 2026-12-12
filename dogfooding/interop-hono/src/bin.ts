import { startServer } from "./server.ts";

const port = Number(process.env.PORT ?? "8911");
const apiKey = process.env.API_KEY ?? "field-notes-dev-key";
const server = await startServer(port, apiKey);
console.log(`interop-hono listening on http://127.0.0.1:${server.port}`);
