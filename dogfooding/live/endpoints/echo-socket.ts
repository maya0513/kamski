import { defineEndpoint, socket } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

const receive = v.object({ text: v.string() });
const send = v.object({ text: v.string() });

export default defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: socket({ receive, send }),
    path: "/api/echo",
  },
  (_input, _ctx, _resolved, socket) => {
    socket.send({ text: "connected" });
    socket.onMessage((message) => {
      socket.send({ text: `echo: ${message.text}` });
    });
  },
);
