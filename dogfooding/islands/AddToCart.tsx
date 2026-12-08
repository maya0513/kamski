import { defineIsland } from "@kamski-js/frontend";
import { addToCart } from "../lib/cart-store.ts";

export interface AddToCartProps {
  slug: string;
  name: string;
  stock: number;
}

export function AddToCart(props: AddToCartProps) {
  if (props.stock <= 0) {
    return <p>Out of stock</p>;
  }
  return (
    <button type="button" onClick={() => addToCart(props.slug)}>
      Add {props.name} to cart
    </button>
  );
}

export default defineIsland(AddToCart, { trigger: "load" });
