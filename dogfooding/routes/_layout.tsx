import type { LayoutProps } from "@kamski-js/frontend";
import CartWidget from "../islands/CartWidget.tsx";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Saurus Institute</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/notes">Field notes</a> <a href="/specimens">Specimens</a>{" "}
          <a href="/shop">Shop</a> <a href="/live">Live dig</a> <a href="/appraisal">Appraisal</a>{" "}
          <a href="/status">Park status</a> <a href="/research">Research API</a>{" "}
          <a href="/account">Account</a> <a href="/admin">Admin</a>
        </nav>
        <CartWidget />
      </header>
      {props.children}
      <footer>
        <p>Saurus Institute — a fictional dinosaur research institute. Built with kamski.</p>
      </footer>
    </>
  );
}
