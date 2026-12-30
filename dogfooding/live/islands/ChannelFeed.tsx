import { defineIsland } from "@kamski-js/frontend";
import { isApiEventParseError } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ChannelName } from "../server/data.ts";
import { apiClient } from "../lib/api.ts";

const channels: { label: string; name: ChannelName }[] = [
  { label: "Gate", name: "gate" },
  { label: "Safety", name: "safety" },
  { label: "Weather", name: "weather" },
  { label: "Legacy drill", name: "legacy" },
];

interface ShownMessage {
  level: string;
  seq: number;
  text: string;
}

export function ChannelFeed() {
  const [channel, setChannel] = useState<ChannelName>("gate");
  const [messages, setMessages] = useState<ShownMessage[]>([]);
  const [connection, setConnection] = useState("connecting");
  const [reconnects, setReconnects] = useState(0);
  const lastSeq = useRef(0);
  const selectedChannel = useRef(channel);
  const subscribedChannel = useRef(channel);
  useEffect(() => {
    if (subscribedChannel.current !== channel) {
      subscribedChannel.current = channel;
      lastSeq.current = 0;
    }
    let active = true;
    const subscription = apiClient().subscribe(
      "GET /api/channels/[channel]/events",
      {
        heartbeat: (data) => {
          if (!active || data.channel !== selectedChannel.current || data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
        },
        message: (data) => {
          if (!active || data.channel !== selectedChannel.current || data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
          setMessages((current) => [...current, data].slice(-6));
        },
        onError: (error) => {
          if (active) {
            setConnection(
              isApiEventParseError(error)
                ? `dropped a malformed ${error.event} event; the stream is still open`
                : "connection lost; the browser will retry from the last event",
            );
          }
        },
        onStreamError: (data) => {
          if (active) {
            setConnection(`stream error: ${data.message}; the browser will retry`);
          }
        },
      },
      { params: { channel }, query: { since: String(lastSeq.current) } },
    );
    return () => {
      active = false;
      subscription.close();
    };
  }, [channel, reconnects]);
  return (
    <section>
      <h2>Site channels</h2>
      <p>
        {channels.map((entry) => (
          <button
            key={entry.name}
            type="button"
            onClick={() => {
              selectedChannel.current = entry.name;
              setMessages([]);
              setConnection("connecting");
              setChannel(entry.name);
            }}
          >
            {entry.label}
          </button>
        ))}
      </p>
      <p>
        Listening to the {channel} channel: {connection}.
      </p>
      {messages.length === 0 ? (
        <p>No messages on this channel yet.</p>
      ) : (
        <ul>
          {messages.map((entry) => (
            <li key={entry.seq}>
              #{entry.seq} [{entry.level}] {entry.text}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => {
          setConnection("reconnecting");
          setReconnects((current) => current + 1);
        }}
      >
        Reconnect this channel
      </button>
    </section>
  );
}

export default defineIsland(ChannelFeed, { trigger: "load" });
