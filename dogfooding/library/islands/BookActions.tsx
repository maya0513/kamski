import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function BookActions(props: { slug: string }) {
  const [message, setMessage] = useState("");

  const borrow = async (): Promise<void> => {
    try {
      const { body: loan } = await apiClient().request("POST /api/books/[slug]/borrow", {
        params: { slug: props.slug },
      });
      setMessage(`Borrowed. Due back on ${loan.dueAt}.`);
    } catch {
      setMessage("Borrowing failed. Sign in, or check whether a copy is available.");
    }
  };

  const reserve = async (): Promise<void> => {
    try {
      const { body: reservation } = await apiClient().request("POST /api/books/[slug]/reserve", {
        params: { slug: props.slug },
      });
      setMessage(`Reserved. You are number ${reservation.position} in the queue.`);
    } catch {
      setMessage("Reserving failed. Sign in, or borrow the copy on the shelf instead.");
    }
  };

  return (
    <section>
      <p>
        <button type="button" onClick={() => void borrow()}>
          Borrow this book
        </button>{" "}
        <button type="button" onClick={() => void reserve()}>
          Reserve this book
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(BookActions, { trigger: "load" });
