/**
 * フォーム送信の小さなヘルパ（クライアント専用）。
 *
 * 型付きクライアント（api-client）の上に薄く乗り、送信→検証の
 * 失敗（ValidationError）→項目別の表示、までを1か所にまとめる。
 * ページのデータ取得（load）とは別物であり、二重化しない：これは
 * island の中だけで完結する送信の道具である。
 *
 * 表示の約束：項目ごとの失敗は、フォーム内にある
 * `data-kamski-error-for="<項目名>"` の要素に文章を入れ、同じ
 * 名前の入力には aria-invalid="true" を付ける。送信のたびに
 * 前回の表示は消してから始める。検証以外の失敗は、握りつぶさず
 * onError（必須）に渡す。
 */
import { ValidationError, type ValidationIssue } from "./api-client.ts";

/** フォームの値。同じ名前が複数あれば最初の一つ（サーバ側の読みと一致）。 */
export type FormValues = Record<string, FormDataEntryValue>;

/**
 * 検証の失敗を項目名→文章の列にまとめる。項目名は issue の
 * path の最後の要素（["body", "text"] なら "text"）である。
 */
export function validationIssuesByField(
  issues: readonly ValidationIssue[],
): Record<string, string[]> {
  const byField: Record<string, string[]> = {};
  for (const issue of issues) {
    const last = issue.path.at(-1),
      field = last === undefined ? "" : String(last),
      existing = byField[field];
    if (existing === undefined) {
      byField[field] = [issue.message];
    } else {
      existing.push(issue.message);
    }
  }
  return byField;
}

function collectFormValues(form: HTMLFormElement): FormValues {
  const values: FormValues = {};
  for (const [name, value] of new FormData(form).entries()) {
    if (!Object.hasOwn(values, name)) {
      values[name] = value;
    }
  }
  return values;
}

function clearValidationErrors(form: HTMLFormElement): void {
  for (const el of form.querySelectorAll("[data-kamski-error-for]")) {
    el.textContent = "";
  }
  for (const el of form.querySelectorAll("[aria-invalid]")) {
    el.removeAttribute("aria-invalid");
  }
}

function showValidationErrors(form: HTMLFormElement, issues: readonly ValidationIssue[]): void {
  const byField = validationIssuesByField(issues);
  for (const [field, messages] of Object.entries(byField)) {
    for (const el of form.querySelectorAll<HTMLElement>("[data-kamski-error-for]")) {
      if (el.dataset.kamskiErrorFor === field) {
        el.textContent = messages.join(" ");
      }
    }
    for (const el of form.querySelectorAll("[name]")) {
      if (el.getAttribute("name") === field) {
        el.setAttribute("aria-invalid", "true");
      }
    }
  }
}

export interface BindFormOptions {
  /** 送信時の処理（通常は型付きクライアントの呼び出し）。 */
  onSubmit(values: FormValues): Promise<void> | void;
  /** 検証以外の失敗の受け先。握りつぶさないため必須にしている。 */
  onError(error: unknown): void;
  /** 成功後に呼ばれる（任意）。 */
  onSuccess?(): void;
}

/**
 * フォームに送信の振る舞いを結び付ける。戻り値は結び付けの解除。
 * 送信は通常の画面遷移を止め（preventDefault）、値を集めて
 * onSubmit に渡す。ValidationError は項目別に表示し、それ以外の
 * 失敗は onError に渡す。
 */
export function bindForm(form: HTMLFormElement, options: BindFormOptions): () => void {
  const run = async (event: Event): Promise<void> => {
    event.preventDefault();
    clearValidationErrors(form);
    try {
      await options.onSubmit(collectFormValues(form));
    } catch (error) {
      if (error instanceof ValidationError) {
        showValidationErrors(form, error.issues);
      } else {
        options.onError(error);
      }
      return;
    }
    options.onSuccess?.();
  };
  const listener = (event: Event): void => {
    run(event).catch((error: unknown) => {
      // 送信の失敗は run の中で onError へ渡し済みであり、ここへ
      // 来るのは onError 自体の例外だけである。受け先は残って
      // いないため、最後の受け皿としてコンソールに残す。
      console.error(error);
    });
  };
  form.addEventListener("submit", listener);
  return (): void => {
    form.removeEventListener("submit", listener);
  };
}
