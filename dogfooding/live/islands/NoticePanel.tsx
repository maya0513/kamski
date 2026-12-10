import { defineIsland } from "@kamski-js/frontend";

export interface NoticePanelProps {
  note: string;
}

export function NoticePanel(props: NoticePanelProps) {
  return (
    <aside>
      <h2>Notice of the day</h2>
      <p>{props.note}</p>
    </aside>
  );
}

export default defineIsland(NoticePanel, { trigger: "visible" });
