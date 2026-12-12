import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function ReservationActions(props: { reservationId: string }) {
  const [message, setMessage] = useState("");

  const cancel = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/reservations/[id]/cancel", {
        params: { id: props.reservationId },
      });
      setMessage("Reservation cancelled.");
    } catch {
      setMessage("Cancelling failed. The reservation may already be closed.");
    }
  };

  return (
    <span>
      <button type="button" onClick={() => void cancel()}>
        Cancel reservation
      </button>
      {message !== "" ? <span role="status"> {message}</span> : null}
    </span>
  );
}

export default defineIsland(ReservationActions, { trigger: "load" });
