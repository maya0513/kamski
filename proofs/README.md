# 証明（Lean 4）

kamski の serializer の核を小さく形式化したモデルと、定理を1つ：値のエンコードをデコードすると元の値に戻る（`KamskiProofs.lean` の `decodeF_encode`）。

ビルド：

```sh
export PATH="$HOME/.elan/bin:$PATH"   # elan の shim はここにある
lake build
```

ツールチェーンは Lean 4.36.0 で、`lean-toolchain` で固定している。導入は elan（Lean のツールチェーン管理ツールで、rustup と同じ形）経由：mise が `github:leanprover/elan` で elan-init インストーラを入れ、elan が実ツールチェーンを `~/.elan` に入れ、プロジェクトごとの `lean-toolchain` ファイルがバージョンの正本になる。Ubuntu の apt にも elan 4.1.2 があるが、古く、sudo が必要で、プロジェクト単位で固定できないため採用しなかった。

範囲について正直に書くと：これは*モデル*（木構造の値、トークン列、fuel で制限したデコード）の性質の証明であり、TypeScript 実装そのものの正しさの証明ではない。ただし設計への帰結は本物で、モデルの fuel 上限こそが、`packages/kamski/src/serializer.ts` の `deserialize` が `maxDepth` を取る理由である。無制限の構造的再帰は Lean の終了性検査に落ちるものであり、同じ上限が悪意あるペイロードによるスタックの際限ない増大も防ぐ。`#print axioms decodeF_encode` の結果は標準公理（propext、Quot.sound）のみで、`sorry` はどこにもない。
