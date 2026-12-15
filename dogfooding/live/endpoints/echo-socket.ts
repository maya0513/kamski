import { defineEndpoint, socket, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

const receive = v.object({ text: v.string() });
const send = v.object({ text: v.string() });

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: socket({ receive, send }),
    path: "/api/echo",
    responseHeaders: {
      "x-live-echo": { description: "Marks the echo socket upgrade.", required: true },
    },
  },
  (_input, _ctx, _resolved, socket) => {
    socket.send({ text: "connected" });
    socket.onMessage((message) => {
      socket.send({ text: `echo: ${message.text}` });
    });
    return withResponse(undefined, {
      headers: { "x-live-echo": "dogfooding" },
      setCookie: "live_echo=connected; Path=/; SameSite=Lax",
    });
  },
);
