import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";

export function ClientClock() {
  const [now, setNow] = useState("your clock has not ticked yet");
  useEffect(() => {
    setNow(new Date().toLocaleTimeString());
  }, []);
  return (
    <p>
      Desk clock, from your device: <span>{now}</span>
    </p>
  );
}

export default defineIsland(ClientClock, { trigger: "only" });
