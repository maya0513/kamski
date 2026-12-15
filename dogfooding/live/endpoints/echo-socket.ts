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
  (input) => {
    input.socket.send({ text: "connected" });
    input.socket.onMessage((message) => {
      input.socket.send({ text: `echo: ${message.text}` });
    });
  },
);
