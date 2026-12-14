import { signal } from "@preact/signals";

export interface CartLine {
  slug: string;
  qty: number;
}

const STORAGE_KEY = "corner-shop-cart";
const CHANGE_EVENT = "corner-shop-cart-changed";
const instance = Symbol("corner-shop-cart");

export const cartLines = signal<CartLine[]>(loadInitial());

if (typeof window !== "undefined") {
  window.addEventListener(CHANGE_EVENT, (event) => {
    if ((event as CustomEvent<symbol>).detail !== instance) {
      refreshCart();
    }
  });
}

function loadInitial(): CartLine[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (line): line is CartLine =>
        typeof line === "object" &&
        line !== null &&
        typeof (line as CartLine).slug === "string" &&
        typeof (line as CartLine).qty === "number",
    );
  } catch {
    return [];
  }
}

export function refreshCart(): void {
  cartLines.value = loadInitial();
}

function persist(lines: CartLine[]): void {
  cartLines.value = lines;
  if (typeof window === "undefined") {
    return;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: instance }));
}

export function addToCart(slug: string): void {
  const lines = cartLines.value.map((line) => ({ ...line }));
  const existing = lines.find((line) => line.slug === slug);
  if (existing === undefined) {
    lines.push({ slug, qty: 1 });
  } else {
    existing.qty += 1;
  }
  persist(lines);
}

export function setCartQty(slug: string, qty: number): void {
  const lines = cartLines.value
    .map((line) => (line.slug === slug ? { slug, qty } : { ...line }))
    .filter((line) => line.qty > 0);
  persist(lines);
}

export function clearCart(): void {
  persist([]);
}

export function cartCount(): number {
  return cartLines.value.reduce((sum, line) => sum + line.qty, 0);
}
