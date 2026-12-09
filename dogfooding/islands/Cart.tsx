import { defineIsland } from "@kamski-js/frontend";
import { readCsrfToken } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";
import { cartLines, clearCart, setCartQty } from "../lib/cart-store.ts";

const formControls = apiClient().form("POST /api/orders");

interface QuoteLine {
  lineTotal: number;
  name: string;
  qty: number;
  slug: string;
  unitPrice: number;
}

interface Quote {
  lines: QuoteLine[];
  total: number;
}

interface PlacedOrder {
  id: string;
  total: number;
}

export function Cart() {
  const formRef = useRef<HTMLFormElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [message, setMessage] = useState("");
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [signedIn] = useState(() => readCsrfToken() !== null);
  const fields = formControls.fields;

  const loadQuote = async (): Promise<void> => {
    const items = cartLines.value.map((line) => ({ qty: line.qty, slug: line.slug }));
    if (items.length === 0) {
      setQuote({ lines: [], total: 0 });
      setQuoteError("");
      return;
    }
    try {
      const result = await apiClient().request("POST /api/cart/quote", { body: { items } });
      setQuote(result);
      setQuoteError("");
    } catch {
      setQuoteError("Could not price the cart. Please reload and try again.");
    }
  };

  useEffect(() => {
    void loadQuote();
  }, []);

  useEffect(() => {
    const form = formRef.current;
    if (form === null) {
      return undefined;
    }
    return formControls.bind(form, {
      externalFields: ["items"],
      onError: () => {
        setMessage("Checkout failed. Your cart may exceed the stock on hand.");
      },
      onSubmit: async (values) => {
        const items = cartLines.value.map((line) => ({ qty: line.qty, slug: line.slug }));
        const order = await apiClient().request("POST /api/orders", {
          body: {
            address: values.address,
            items,
            name: values.name,
          },
        });
        clearCart();
        setPlaced({ id: order.id, total: order.total });
        setQuote({ lines: [], total: 0 });
        setMessage("");
      },
    });
  }, []);

  const changeQty = (slug: string, qty: number): void => {
    setCartQty(slug, qty);
    void loadQuote();
  };

  return (
    <section>
      {placed !== null ? (
        <p>
          Order {placed.id} placed. Total: ¥{placed.total}. Thank you!
        </p>
      ) : null}
      {quote === null ? <p>Pricing your cart…</p> : null}
      {quoteError !== "" ? <p role="alert">{quoteError}</p> : null}
      {quote !== null && quote.lines.length === 0 ? <p>Your cart is empty.</p> : null}
      {quote !== null && quote.lines.length > 0 ? (
        <>
          <ul>
            {quote.lines.map((line) => (
              <li key={line.slug}>
                {line.name} — ¥{line.unitPrice} ×{" "}
                <button type="button" onClick={() => changeQty(line.slug, line.qty - 1)}>
                  −
                </button>{" "}
                {line.qty}{" "}
                <button type="button" onClick={() => changeQty(line.slug, line.qty + 1)}>
                  +
                </button>{" "}
                = ¥{line.lineTotal}{" "}
                <button type="button" onClick={() => changeQty(line.slug, 0)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
          <p>Total: ¥{quote.total}</p>
        </>
      ) : null}
      {signedIn ? (
        <form ref={formRef}>
          <p>
            <label>
              Name <input name={fields.name.name} type="text" />
            </label>
          </p>
          <p data-kamski-error-for={fields.name.errorFor} />
          <p>
            <label>
              Address <input name={fields.address.name} type="text" />
            </label>
          </p>
          <p data-kamski-error-for={fields.address.errorFor} />
          <button type="submit">Place order</button>
          {message !== "" ? <p role="alert">{message}</p> : null}
        </form>
      ) : (
        <p>
          <a href="/login">Sign in</a> to check out.
        </p>
      )}
    </section>
  );
}

export default defineIsland(Cart, { trigger: "load" });
