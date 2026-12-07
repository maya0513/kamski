import { endpoint, multipart, v } from "@kamski-js/backend";

/**
 * Multipart 入力の例：ファイルは型付きの値（名前・種別・サイズ・
 * 内容）としてハンドラへ渡る。サイズ上限と種別はスキーマで宣言し、
 * 超過は検証エラー（400）になる。本文全体の上限は dispatcher の
 * 既定（1MB）が別に効く。
 */
export default endpoint(
  {
    auth: "public",
    input: {
      body: multipart(
        v.object({
          file: v.file({ maxSize: 1024, types: ["text/plain"] }),
          note: v.optional(v.string()),
        }),
      ),
    },
    method: "POST",
    output: v.object({ name: v.string(), size: v.number(), type: v.string() }),
    path: "/api/upload",
  },
  (input) => ({
    name: input.body.file.name,
    size: input.body.file.size,
    type: input.body.file.type,
  }),
);
