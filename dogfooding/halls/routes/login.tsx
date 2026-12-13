import { definePage, type ClientLoadContext, type PageProps } from "@kamski-js/frontend";
import { navigate } from "@kamski-js/frontend/client";
import { useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../.kamski/i18n.ts";
import { PageError, PageLoading } from "../components/PageStates.tsx";
import { apiClient } from "../lib/api.ts";

export const page = definePage({
  error: PageError,
  load: ({ locale }: ClientLoadContext<Locale>) => ({ locale }),
  loading: PageLoading,
  render: "client",
  title: (props) => t(props.locale, "login"),
});

export default function Login(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const client = apiClient();
    try {
      const output = await client.request("POST /api/login", { body: { email, password } });
      setMessage(t(locale, "signedInAs", { name: output.name }));
      navigate(localizedPath("/app/halls", locale), { replace: true });
    } catch (error) {
      setMessage(
        client.isDeclaredError("POST /api/login", error)
          ? t(locale, "loginFailed")
          : t(locale, "loadFailed"),
      );
    }
  };
  return (
    <main>
      <h1>{t(locale, "login")}</h1>
      <form onSubmit={submit}>
        <label>
          {t(locale, "email")}
          <input
            autoComplete="email"
            onInput={(event) => setEmail((event.target as HTMLInputElement).value)}
            type="email"
            value={email}
          />
        </label>
        <label>
          {t(locale, "password")}
          <input
            autoComplete="current-password"
            onInput={(event) => setPassword((event.target as HTMLInputElement).value)}
            type="password"
            value={password}
          />
        </label>
        <button type="submit">{t(locale, "login")}</button>
      </form>
      {message === "" ? null : <p role="status">{message}</p>}
    </main>
  );
}
