import { defineIsland } from "@kamski-js/frontend";

export interface DeskStatsProps {
  archiveBytes: bigint;
  counts: Map<string, number>;
  formats: Set<string>;
  openedAt: Date;
}

export function DeskStats(props: DeskStatsProps) {
  return (
    <aside>
      <h2>Desk ledger</h2>
      <p>
        Opened {props.openedAt.toISOString()}; formats accepted: {[...props.formats].join(", ")};
        archive holds {props.archiveBytes.toString()} bytes.
      </p>
      <ul>
        {[...props.counts].map(([label, count]) => (
          <li key={label}>
            {label}: {count}
          </li>
        ))}
      </ul>
    </aside>
  );
}

export default defineIsland(DeskStats, { trigger: "visible" });
