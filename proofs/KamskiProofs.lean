/-
  kamski の serializer のモデル——何が証明されていて、何が証明されて
  いないか。

  これはワイヤ形式の核となる考え方の*モデル*であり、
  packages/frontend/src/serializer.ts の TypeScript コードについての
  証明ではない。

  - 値は木であり、エンコーディングはトークンの列（前置形）である。
  - デコードは fuel で制限される（decodeF は明示的な fuel を取る）。
    これこそが、TS のデコーダが maxDepth で制限される理由である。
    無制限の構造的再帰は Lean の終了性検査が拒否するものであり、
    同じ上限が敵対的なペイロードによるスタックの際限ない増大も防ぐ。

  証明したこと：任意の値 v と size v より大きい任意の fuel について、
  v のエンコーディング（＋任意の後続トークン）をデコードすると、
  v と未消費の後続トークンがそのまま返る。`#print axioms` が示す
  依存公理は標準公理（propext、Quot.sound）のみで、`sorry` はない。
-/
inductive Token where
  | nat : Nat -> Token
  | node : Token
  deriving DecidableEq, Repr

inductive Value where
  | leaf : Nat -> Value
  | node : Value -> Value -> Value
  deriving DecidableEq, Repr

def encode : Value -> List Token
  | .leaf n => [.nat n]
  | .node l r => .node :: (encode l ++ encode r)

def size : Value -> Nat
  | .leaf _ => 1
  | .node l r => size l + size r + 1

def decodeF : Nat -> List Token -> Option (Value × List Token)
  | 0, _ => none
  | _fuel + 1, [] => none
  | _fuel + 1, .nat n :: rest => some (.leaf n, rest)
  | fuel + 1, .node :: rest => do
      let (l, rest1) <- decodeF fuel rest
      let (r, rest2) <- decodeF fuel rest1
      return (.node l r, rest2)

theorem decodeF_encode {fuel : Nat} (v : Value) (rest : List Token)
    (h : size v < fuel) :
    decodeF fuel (encode v ++ rest) = some (v, rest) := by
  induction v generalizing fuel rest with
  | leaf n =>
      cases fuel with
      | zero => simp [size] at h
      | succ f => simp [encode, decodeF]
  | node l r ih_l ih_r =>
      cases fuel with
      | zero => simp [size] at h
      | succ f =>
          have hl : size l < f := by simp [size] at h; omega
          have hr : size r < f := by simp [size] at h; omega
          simp [encode, decodeF, ih_l _ hl, ih_r _ hr]

#print axioms decodeF_encode
