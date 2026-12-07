import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";
import { bindForm } from "@kamski-js/frontend/client";
import { useEffect, useRef } from "preact/hooks";
import { createClient } from "../.kamski/client.ts";

/**
 * フォーム送信ヘルパの例：送信→型付きクライアントの呼び出し→
 * 検証エラーの項目別表示（data-kamski-error-for の要素へ）までを
 * bindForm が担う。検証以外の失敗は onError で受け取る。
 */
const client = createClient();

function EchoForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const result = useSignal("");
  useEffect(() => {
    const form = formRef.current;
    if (form === null) {
      return undefined;
    }
    return bindForm(form, {
      onError: (error) => {
        result.value = `送信に失敗した: ${error instanceof Error ? error.message : String(error)}`;
      },
      onSubmit: async (values) => {
        const output = await client.request("POST /api/echo", {
          body: { text: typeof values.text === "string" ? values.text : "" },
        });
        result.value = `echo: ${output.echo}`;
      },
    });
  }, []);
  return (
    <section>
      <form ref={formRef}>
        <label>
          text <input name="text" type="text" />
        </label>
        <p data-kamski-error-for="text" />
        <button type="submit">/api/echo へ送る</button>
      </form>
      <p>{result.value}</p>
    </section>
  );
}

export default defineIsland(EchoForm);
