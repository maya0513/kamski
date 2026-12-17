namespace SerializerModel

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

end SerializerModel
