import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";
import { cartChangedEvent, cartCount, refreshCart } from "../lib/cart-store.ts";

export function CartWidget() {
  const [count, setCount] = useState(() => cartCount());
  useEffect(() => {
    const update = () => {
      refreshCart();
      setCount(cartCount());
    };
    window.addEventListener(cartChangedEvent, update);
    return () => {
      window.removeEventListener(cartChangedEvent, update);
    };
  }, []);
  return (
    <a href="/cart" aria-label="Cart">
      Cart ({count})
    </a>
  );
}

export default defineIsland(CartWidget, { trigger: "load" });
