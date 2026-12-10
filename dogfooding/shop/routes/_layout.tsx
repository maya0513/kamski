import type { LayoutProps } from "@kamski-js/frontend";
import CartWidget from "../islands/CartWidget.tsx";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Corner Shop</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/products">Products</a> <a href="/notice">Shop notice</a>{" "}
          <a href="/login">Sign in</a> <a href="/account">Account</a> <a href="/admin">Admin</a>
        </nav>
        <CartWidget />
      </header>
      {props.children}
      <footer>
        <p>Corner Shop — a fictional neighborhood general store. Built with kamski.</p>
      </footer>
    </>
  );
}
