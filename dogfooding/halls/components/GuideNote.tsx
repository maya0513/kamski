export function GuideNote(props: {
  childrenHtml: string;
  kind: "info" | "warning";
  title: string;
}) {
  return (
    <aside class={`guide-note guide-note-${props.kind}`}>
      <p>
        <strong>{props.title}</strong>
      </p>
      <div dangerouslySetInnerHTML={{ __html: props.childrenHtml }} />
    </aside>
  );
}
