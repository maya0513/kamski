export function Divider(props: { label: string; level: number }) {
  return (
    <p aria-hidden="true" class="divider" data-level={props.level}>
      {props.label}
    </p>
  );
}
