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

theorem size_pos (v : Value) : 0 < size v := by
  cases v with
  | leaf _ => simp [size]
  | node l r => simp [size]

theorem encode_length (v : Value) : (encode v).length = size v := by
  induction v with
  | leaf _ => rfl
  | node l r ih_l ih_r =>
      simp only [encode, List.length_cons, List.length_append, ih_l, ih_r, size]

theorem encode_injective {a b : Value} (h : encode a = encode b) : a = b := by
  have ha := decodeF_encode (fuel := size a + size b + 1) a []
    (by have hb := size_pos b; omega)
  have hb := decodeF_encode (fuel := size a + size b + 1) b []
    (by have ha2 := size_pos a; omega)
  rw [h] at ha
  simp only [List.append_nil] at ha hb
  rw [ha] at hb
  exact congrArg Prod.fst (Option.some.inj hb)

theorem encode_prefix_unique {a b : Value} {restA restB : List Token}
    (h : encode a ++ restA = encode b ++ restB) : a = b ∧ restA = restB := by
  have ha := decodeF_encode (fuel := size a + size b + 1) a restA
    (by have hb := size_pos b; omega)
  have hb := decodeF_encode (fuel := size a + size b + 1) b restB
    (by have ha2 := size_pos a; omega)
  rw [h] at ha
  rw [ha] at hb
  have h2 := Option.some.inj hb
  exact ⟨congrArg Prod.fst h2, congrArg Prod.snd h2⟩

theorem decodeF_sound : ∀ {fuel : Nat} {toks : List Token} {v : Value}
    {rest : List Token}, decodeF fuel toks = some (v, rest) ->
    toks = encode v ++ rest := by
  intro fuel
  induction fuel with
  | zero => intro toks v rest h; simp [decodeF] at h
  | succ fuel ih =>
      intro toks v rest h
      cases toks with
      | nil => simp [decodeF] at h
      | cons tok toks =>
          cases tok with
          | nat n =>
              simp only [decodeF, Option.some.injEq, Prod.mk.injEq] at h
              obtain ⟨rfl, rfl⟩ := h
              rfl
          | node =>
              simp only [decodeF] at h
              cases hl : decodeF fuel toks with
              | none => simp [hl] at h
              | some pair =>
                  obtain ⟨l, rest1⟩ := pair
                  cases hr : decodeF fuel rest1 with
                  | none => simp [hl, hr] at h
                  | some pair2 =>
                      obtain ⟨r, rest2⟩ := pair2
                      have h2 : (some (.node l r, rest2) :
                          Option (Value × List Token)) = some (v, rest) := by
                        rw [← h]
                        simp [hl, hr]
                      have hv : v = .node l r :=
                        (congrArg Prod.fst (Option.some.inj h2)).symm
                      have hrest : rest = rest2 :=
                        (congrArg Prod.snd (Option.some.inj h2)).symm
                      subst hv
                      subst hrest
                      have htoks := ih hl
                      have hrest1 := ih hr
                      simp [encode, htoks, hrest1, List.append_assoc]

#print axioms decodeF_encode
#print axioms encode_injective
#print axioms encode_prefix_unique
#print axioms decodeF_sound

end SerializerModel
