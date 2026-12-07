/**
 * ランタイム専用の契約：_middleware の形だけを持つ。
 */

/**
 * _middleware の契約（Fresh 流）。routes/ 直下の _middleware の
 * default export がこの型の関数になる。リクエストと next を受け取り、
 * next を呼ばずに Response を返せば短絡し、next の戻りの Response の
 * headers を書き換えて返してもよい。ページへ値を渡す仕組みは持たない
 * （データの出所は load に一本化されている）。適用されるのはランタイム
 * の動的な処理（ページと、どのページにも一致しない場合の 404）であり、
 * 静的成果物とバックエンドのエンドポイントには適用されない。dev でも
 * 同じ範囲に適用される。静的ビルドは _middleware を分類するが適用しない。
 */
export type Middleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response> | Response;
