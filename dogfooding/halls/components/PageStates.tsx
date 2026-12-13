import type { LoadingProps, PageErrorProps } from "@kamski-js/frontend";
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
