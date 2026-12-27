import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function LoanActions(props: { desk: boolean; loanId: string }) {
  const [message, setMessage] = useState("");

  const returnLoan = async (): Promise<void> => {
    try {
      const { body: loan } = await apiClient().request("POST /api/loans/[id]/return", {
        params: { id: props.loanId },
      });
      setMessage(
        loan.fineYen > 0 ? `Returned. Fine due: ¥${loan.fineYen}.` : "Returned. Thank you.",
      );
    } catch {
      setMessage("Returning failed. The loan may already be closed.");
    }
  };

  const renew = async (): Promise<void> => {
    try {
      const { body: loan } = await apiClient().request("POST /api/loans/[id]/renew", {
        params: { id: props.loanId },
      });
      setMessage(`Renewed. New due date: ${loan.dueAt}.`);
    } catch {
      setMessage("Renewing failed. It may be overdue, reserved, or out of renewals.");
    }
  };

  const markLost = async (): Promise<void> => {
    try {
      const { body: loan } = await apiClient().request("POST /api/loans/[id]/lost", {
        params: { id: props.loanId },
      });
      setMessage(`Marked lost. Fee due: ¥${loan.fineYen}.`);
    } catch {
      setMessage("Marking lost failed. Librarians only, and the loan must be active.");
    }
  };

  return (
    <span>
      <button type="button" onClick={() => void returnLoan()}>
        Return
      </button>{" "}
      {props.desk ? (
        <button type="button" onClick={() => void markLost()}>
          Mark lost
        </button>
      ) : (
        <button type="button" onClick={() => void renew()}>
          Renew
        </button>
      )}
      {message !== "" ? <span role="status"> {message}</span> : null}
    </span>
  );
}

export default defineIsland(LoanActions, { trigger: "load" });
