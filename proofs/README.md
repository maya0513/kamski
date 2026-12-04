# 証明（Lean 4）

kamski の核を小さく形式化したモデルと定理が2つある：

- serializer のモデル（`KamskiProofs.lean`）：値のエンコードをデコードすると元の値に戻る（`decodeF_encode`）。
- バックエンドの検証とディスパッチの関所のモデル（`BackendProofs.lean`）：検証を通った値はスキーマに適合する（`validateF_sound`）。ディスパッチが値をハンドラへ進めるのは、アクセスが public か許可がある場合に限られ、進む値は適合している（`dispatch_gate`）。

ビルド：

```sh
export PATH="$HOME/.elan/bin:$PATH"   # elan の shim はここにある
lake build
```

ツールチェーンは Lean 4.36.0 で、`lean-toolchain` で固定している。導入は elan（Lean のツールチェーン管理ツールで、rustup と同じ形）経由：mise が `github:leanprover/elan` で elan-init インストーラを入れ、elan が実ツールチェーンを `~/.elan` に入れ、プロジェクトごとの `lean-toolchain` ファイルがバージョンの正本になる。Ubuntu の apt にも elan 4.1.2 があるが、古く、sudo が必要で、プロジェクト単位で固定できないため採用しなかった。

範囲について正直に書くと：これは*モデル*（木構造の値、トークン列、fuel で制限したデコード）の性質の証明であり、TypeScript 実装そのものの正しさの証明ではない。ただし設計への帰結は本物で、モデルの fuel 上限こそが、`packages/frontend/src/serializer.ts` の `deserialize` が `maxDepth` を取る理由である。無制限の構造的再帰は Lean の終了性検査に落ちるものであり、同じ上限が悪意あるペイロードによるスタックの際限ない増大も防ぐ。`#print axioms decodeF_encode` の結果は標準公理（propext、Quot.sound）のみで、`sorry` はどこにもない。

バックエンド側のモデルについても範囲は正直に書く：これは packages/backend の TypeScript 実装そのものの証明ではなく、検証とディスパッチの考え方のモデルである。数値は Int で表し（int 部品と min/max のモデル化であり、通常の number の厳密な意味は扱わない）、文字列の長さと pattern、クエリの読み替え（coerce）は扱わない。リテラルは文字列リテラルとしてモデル化する。フィールド名が重ならないこと（UniqueKeys）を仮定するが、これは TS 側の shape が Record でありキーの重複を表現できないことに対応する。`#print axioms` が示す依存公理は `validateF_sound` / `dispatch_gate` とも propext のみで、`sorry` はない。
