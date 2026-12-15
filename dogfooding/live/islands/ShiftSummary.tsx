import { defineIsland } from "@kamski-js/frontend";

export interface ShiftSummaryProps {
  boardSerial: bigint;
  openedAt: Date;
  tags: Set<string>;
  zoneTasks: Map<string, number>;
}

export function ShiftSummary(props: ShiftSummaryProps) {
  return (
    <section>
      <h2>Shift summary</h2>
      <p>
        Board #{props.boardSerial.toString()} opened at {props.openedAt.toISOString()}. Tags:{" "}
        {[...props.tags].join(", ")}.
      </p>
      <ul>
        {[...props.zoneTasks].map(([zone, tasks]) => (
          <li key={zone}>
            {zone}: {tasks} open tasks
          </li>
        ))}
      </ul>
    </section>
  );
}

export default defineIsland(ShiftSummary, { trigger: "only" });
