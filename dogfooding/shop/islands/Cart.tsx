import { defineIsland } from "@kamski-js/frontend";
import { readCsrfToken } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Outputs } from "#kamski/client";
import { apiClient } from "../lib/api.ts";
import { cartLines, clearCart, setCartQty } from "../lib/cart-store.ts";

const formControls = apiClient().form("POST /api/orders");

type Quote = Outputs["POST /api/cart/quote"];

type PlacedOrder = Outputs["POST /api/orders"];

export function Cart() {
  const formRef = useRef<HTMLFormElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [message, setMessage] = useState("");
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [signedIn] = useState(() => readCsrfToken() !== null);
  const [couponCode, setCouponCode] = useState("");
  const couponRef = useRef("");
  const checkoutKeyRef = useRef<{ key: string; payload: string } | null>(null);
  const fields = formControls.fields;

  const loadQuote = async (): Promise<void> => {
    const items = cartLines.value.map((line) => ({ qty: line.qty, slug: line.slug }));
    if (items.length === 0) {
      setQuote({ couponCode: null, discount: 0, lines: [], subtotal: 0, total: 0 });
      setQuoteError("");
      return;
    }
    try {
      const code = couponRef.current.trim();
      const { body: result } = await apiClient().request("POST /api/cart/quote", {
        body: code === "" ? { items } : { couponCode: code, items },
      });
      setQuote(result);
      setQuoteError("");
    } catch (error) {
      setQuote(null);
      const client = apiClient();
      if (client.isDeclaredError("POST /api/cart/quote", error)) {
        const body = error.body;
        if (body.error === "insufficient_stock") {
          setQuoteError(`Not enough stock for ${body.slug}. Reduce the quantity and try again.`);
        } else if (body.error === "unknown_product") {
          setQuoteError(`${body.slug} is no longer available. Remove it from the cart.`);
        } else if (body.error === "unknown_coupon") {
          setQuoteError("That coupon code is not recognised.");
        } else if (body.error === "coupon_minimum") {
          setQuoteError("The cart total is below the minimum for that coupon.");
        } else {
          setQuoteError("That coupon has been used up.");
        }
      } else {
        setQuoteError("Could not price the cart. Please reload and try again.");
      }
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
      externalFields: ["couponCode", "items"],
      onError: () => {
        setMessage("Checkout failed. Your cart may exceed the stock on hand.");
      },
      onSubmit: async (values) => {
        const items = cartLines.value.map((line) => ({ qty: line.qty, slug: line.slug }));
        const code = couponRef.current.trim();
        const body = {
          address: values.address,
          ...(code === "" ? {} : { couponCode: code }),
          items,
          name: values.name,
        };
        const payload = JSON.stringify(body);
        if (checkoutKeyRef.current?.payload !== payload) {
          checkoutKeyRef.current = { key: crypto.randomUUID(), payload };
        }
        const { body: order } = await apiClient().request("POST /api/orders", {
          body,
          idempotencyKey: checkoutKeyRef.current.key,
        });
        checkoutKeyRef.current = null;
        clearCart();
        setPlaced(order);
        setQuote({ couponCode: null, discount: 0, lines: [], subtotal: 0, total: 0 });
        setMessage("");
      },
    });
  }, []);

  const changeQty = (slug: string, qty: number): void => {
    setCartQty(slug, qty);
    void loadQuote();
  };

  const couponControls = (
    <p>
      <label>
        Coupon code{" "}
        <input
          type="text"
          value={couponCode}
          onInput={(event) => {
            couponRef.current = (event.target as HTMLInputElement).value;
            setCouponCode(couponRef.current);
          }}
        />
      </label>{" "}
      <button type="button" onClick={() => void loadQuote()}>
        Apply coupon
      </button>
    </p>
  );

  return (
    <section>
      {placed !== null ? (
        <p>
          Order {placed.id} placed. Total: ¥{placed.total}. Thank you!
        </p>
      ) : null}
      {quote === null && quoteError === "" ? <p>Pricing your cart…</p> : null}
      {quoteError !== "" ? <p role="alert">{quoteError}</p> : null}
      {quote === null && quoteError !== "" && cartLines.value.length > 0 ? (
        <ul>
          {cartLines.value.map((line) => (
            <li key={line.slug}>
              {line.slug}{" "}
              <button type="button" onClick={() => changeQty(line.slug, line.qty - 1)}>
                −
              </button>{" "}
              {line.qty}{" "}
              <button type="button" onClick={() => changeQty(line.slug, line.qty + 1)}>
                +
              </button>{" "}
              <button type="button" onClick={() => changeQty(line.slug, 0)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {quote === null && quoteError !== "" && cartLines.value.length > 0 ? couponControls : null}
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
          {quote.discount > 0 ? (
            <p>
              Coupon {quote.couponCode}: -¥{quote.discount}
            </p>
          ) : null}
          <p>Total: ¥{quote.total}</p>
          {couponControls}
        </>
      ) : null}
      {signedIn ? (
        <form {...formControls.attrs} ref={formRef}>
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
