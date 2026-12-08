import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";
import { cartCount, cartLines } from "../lib/cart-store.ts";

export function CartWidget() {
  const [count, setCount] = useState(() => cartCount());
  useEffect(() => cartLines.subscribe(() => setCount(cartCount())), []);
  return (
    <a href="/cart" aria-label="Cart">
      Cart ({count})
    </a>
  );
}

export default defineIsland(CartWidget, { trigger: "load" });
