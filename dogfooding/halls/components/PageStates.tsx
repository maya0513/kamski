import type { LoadingProps, NotFoundProps, PageErrorProps } from "@kamski-js/frontend";
import { t, type Locale } from "../.kamski/i18n.ts";

export function PageLoading(props: LoadingProps<Locale>) {
  return <p role="status">{t(props.locale, "loading")}</p>;
}

export function PageError(props: PageErrorProps<Locale>) {
  return (
    <div role="alert">
      <p>{t(props.locale, "loadFailed")}</p>
      <button onClick={props.retry} type="button">
        {t(props.locale, "retry")}
      </button>
    </div>
  );
}

export function PageNotFound(props: NotFoundProps<Locale>) {
  return (
    <main>
      <h1>{t(props.locale, "notFoundHeading")}</h1>
      <p>{t(props.locale, "notFoundBody")}</p>
    </main>
  );
}
