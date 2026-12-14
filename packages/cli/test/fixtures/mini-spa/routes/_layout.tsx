import { defineLayout, type LayoutProps } from "@kamski-js/frontend";

export const layout = defineLayout({
  error: (props) => (
    <div>
      <p>layout failed to load</p>
      <button onClick={props.retry} type="button">
        Retry
      </button>
    </div>
  ),
  loading: () => <p>layout loading</p>,
  notFound: () => <p>layout missing item</p>,
});

export default function Layout(props: LayoutProps) {
  return (
    <>
      <nav>
        <a href="/">Home</a> <a href="/app/items">Items</a> <a href="/status">Status</a>
      </nav>
      {props.children}
    </>
  );
}
