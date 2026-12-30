export function Callout(props: { childrenHtml: string; kind: string; title: string }) {
  return (
    <aside class={`callout callout-${props.kind}`}>
      <p>
        <strong>{props.title}</strong>
      </p>
      <div dangerouslySetInnerHTML={{ __html: props.childrenHtml }} />
    </aside>
  );
}
