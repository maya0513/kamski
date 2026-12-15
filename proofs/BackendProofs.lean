namespace BackendModel

inductive Value where
  | null : Value
  | bool : Bool -> Value
  | int : Int -> Value
  | str : String -> Value
  | arr : List Value -> Value
  | obj : List (String × Value) -> Value

inductive Schema where
  | sNull : Schema
  | sBool : Schema
  | sInt : Option Int -> Option Int -> Schema
  | sStr : Schema
  | sLit : String -> Schema
  | sArr : Schema -> Schema
  | sObj : List (String × Schema × Bool) -> Schema
  | sUnion : List Schema -> Schema

def lookup (key : String) : List (String × Value) -> Option Value
  | [] => none
  | (k, v) :: rest => if k = key then some v else lookup key rest

theorem lookup_none {entries : List (String × Value)} {name : String}
    (h : lookup name entries = none) : ∀ v, (name, v) ∉ entries := by
  induction entries with
  | nil => simp
  | cons head rest ih =>
      obtain ⟨k, v0⟩ := head
      intro v hv
      rw [List.mem_cons] at hv
      simp only [lookup] at h
      by_cases hk : k = name
      · subst hk; simp at h
      · have hrest : lookup name rest = none := by simpa [hk] using h
        cases hv with
        | inl heq => exact hk (Prod.ext_iff.mp heq).1.symm
        | inr hmem => exact ih hrest v hmem

inductive NoDupKeys : List (String × Schema × Bool) -> Prop where
  | nil : NoDupKeys []
  | cons {name : String} {s : Schema} {opt : Bool}
      {rest : List (String × Schema × Bool)} :
      (∀ sk ok, (name, sk, ok) ∉ rest) -> NoDupKeys rest ->
      NoDupKeys ((name, s, opt) :: rest)

inductive UniqueKeys : Schema -> Prop where
  | uNull : UniqueKeys .sNull
  | uBool : UniqueKeys .sBool
  | uInt {lo hi : Option Int} : UniqueKeys (.sInt lo hi)
  | uStr : UniqueKeys .sStr
  | uLit {s : String} : UniqueKeys (.sLit s)
  | uArr {s : Schema} : UniqueKeys s -> UniqueKeys (.sArr s)
  | uObj {fields : List (String × Schema × Bool)} :
      NoDupKeys fields ->
      (∀ f, f ∈ fields -> UniqueKeys f.2.1) ->
      UniqueKeys (.sObj fields)
  | uUnion {ss : List Schema} :
      (∀ s, s ∈ ss -> UniqueKeys s) -> UniqueKeys (.sUnion ss)

mutual

inductive FieldsConform : List (String × Schema × Bool) -> List (String × Value) -> Prop where
  | nil {entries : List (String × Value)} : FieldsConform [] entries
  | present {name : String} {s : Schema} {opt : Bool}
      {rest : List (String × Schema × Bool)} {entries : List (String × Value)} {v : Value} :
      (name, v) ∈ entries -> Conform s v -> FieldsConform rest entries ->
      FieldsConform ((name, s, opt) :: rest) entries
  | absent {name : String} {s : Schema} {rest : List (String × Schema × Bool)}
      {entries : List (String × Value)} :
      (∀ v, (name, v) ∉ entries) -> FieldsConform rest entries ->
      FieldsConform ((name, s, true) :: rest) entries

inductive Conform : Schema -> Value -> Prop where
  | cNull : Conform .sNull .null
  | cBool (b : Bool) : Conform .sBool (.bool b)
  | cInt {lo hi : Option Int} {n : Int}
      (hlo : ∀ m, lo = some m -> m ≤ n) (hhi : ∀ m, hi = some m -> n ≤ m) :
      Conform (.sInt lo hi) (.int n)
  | cStr (s : String) : Conform .sStr (.str s)
  | cLit (s : String) : Conform (.sLit s) (.str s)
  | cArr {s : Schema} {vs : List Value}
      (h : ∀ v, v ∈ vs -> Conform s v) : Conform (.sArr s) (.arr vs)
  | cObj {fields : List (String × Schema × Bool)} {entries : List (String × Value)}
      (hu : UniqueKeys (.sObj fields))
      (h : FieldsConform fields entries)
      (hstrip : ∀ k v, (k, v) ∈ entries -> ∃ s opt, (k, s, opt) ∈ fields) :
      Conform (.sObj fields) (.obj entries)
  | cUnion {ss : List Schema} {s : Schema} {v : Value}
      (hmem : s ∈ ss) (h : Conform s v) : Conform (.sUnion ss) v

end

theorem FieldsConform_cons {name : String} {x : Value} :
    ∀ {fields : List (String × Schema × Bool)} {entries : List (String × Value)},
      FieldsConform fields entries ->
      (∀ k s opt, (k, s, opt) ∈ fields -> k ≠ name) ->
      FieldsConform fields ((name, x) :: entries) := by
  intro fields
  induction fields with
  | nil =>
      intro entries _ _
      exact FieldsConform.nil
  | cons head rest ih =>
      cases head with
      | mk k0 sf =>
          cases sf with
          | mk s0 opt0 =>
              intro entries h hu
              have hu' : ∀ k s opt, (k, s, opt) ∈ rest -> k ≠ name :=
                fun k s opt hk => hu k s opt (List.Mem.tail _ hk)
              have hk0 : k0 ≠ name := hu k0 s0 opt0 (List.Mem.head rest)
              cases h with
              | present hm hc hrest =>
                  exact FieldsConform.present (List.Mem.tail _ hm) hc (ih hrest hu')
              | absent ha hrest =>
                  refine FieldsConform.absent ?_ (ih hrest hu')
                  intro v hv
                  cases hv with
                  | head => exact hk0 rfl
                  | tail _ hmem => exact ha v hmem

def intOk (lo hi : Option Int) (n : Int) : Bool :=
  decide ((∀ m, lo = some m -> m ≤ n) ∧ ∀ m, hi = some m -> n ≤ m)

theorem intOk_lo {lo hi : Option Int} {n : Int} (h : intOk lo hi n = true) :
    ∀ m, lo = some m -> m ≤ n := by
  have h2 : (∀ m, lo = some m -> m ≤ n) ∧ ∀ m, hi = some m -> n ≤ m :=
    of_decide_eq_true h
  exact h2.1

theorem intOk_hi {lo hi : Option Int} {n : Int} (h : intOk lo hi n = true) :
    ∀ m, hi = some m -> n ≤ m := by
  have h2 : (∀ m, lo = some m -> m ≤ n) ∧ ∀ m, hi = some m -> n ≤ m :=
    of_decide_eq_true h
  exact h2.2

def validateList (validate : Value -> Option Value) : List Value -> Option (List Value)
  | [] => some []
  | v :: vs =>
      match validate v with
      | none => none
      | some v' =>
          match validateList validate vs with
          | none => none
          | some vs' => some (v' :: vs')

def validateFields (validate : Schema -> Value -> Option Value)
    (entries : List (String × Value)) :
    List (String × Schema × Bool) -> Option (List (String × Value))
  | [] => some []
  | (name, s, opt) :: rest =>
      match validateFields validate entries rest with
      | none => none
      | some tail =>
          match lookup name entries with
          | some raw =>
              match validate s raw with
              | some v' => some ((name, v') :: tail)
              | none => none
          | none => if opt then some tail else none

def validateUnion (validate : Schema -> Value -> Option Value) (v : Value) :
    List Schema -> Option Value
  | [] => none
  | s :: ss =>
      match validate s v with
      | some v' => some v'
      | none => validateUnion validate v ss

def validateF : Nat -> Schema -> Value -> Option Value
  | 0, _, _ => none
  | _fuel + 1, .sNull, .null => some .null
  | _fuel + 1, .sNull, .bool _ => none
  | _fuel + 1, .sNull, .int _ => none
  | _fuel + 1, .sNull, .str _ => none
  | _fuel + 1, .sNull, .arr _ => none
  | _fuel + 1, .sNull, .obj _ => none
  | _fuel + 1, .sBool, .bool b => some (.bool b)
  | _fuel + 1, .sBool, .null => none
  | _fuel + 1, .sBool, .int _ => none
  | _fuel + 1, .sBool, .str _ => none
  | _fuel + 1, .sBool, .arr _ => none
  | _fuel + 1, .sBool, .obj _ => none
  | _fuel + 1, .sInt lo hi, .int n =>
      if intOk lo hi n then some (.int n) else none
  | _fuel + 1, .sInt _ _, .null => none
  | _fuel + 1, .sInt _ _, .bool _ => none
  | _fuel + 1, .sInt _ _, .str _ => none
  | _fuel + 1, .sInt _ _, .arr _ => none
  | _fuel + 1, .sInt _ _, .obj _ => none
  | _fuel + 1, .sStr, .str s => some (.str s)
  | _fuel + 1, .sStr, .null => none
  | _fuel + 1, .sStr, .bool _ => none
  | _fuel + 1, .sStr, .int _ => none
  | _fuel + 1, .sStr, .arr _ => none
  | _fuel + 1, .sStr, .obj _ => none
  | _fuel + 1, .sLit expected, .str s => if s = expected then some (.str s) else none
  | _fuel + 1, .sLit _, .null => none
  | _fuel + 1, .sLit _, .bool _ => none
  | _fuel + 1, .sLit _, .int _ => none
  | _fuel + 1, .sLit _, .arr _ => none
  | _fuel + 1, .sLit _, .obj _ => none
  | fuel + 1, .sArr item, .arr vs => (validateList (validateF fuel item) vs).map .arr
  | _fuel + 1, .sArr _, .null => none
  | _fuel + 1, .sArr _, .bool _ => none
  | _fuel + 1, .sArr _, .int _ => none
  | _fuel + 1, .sArr _, .str _ => none
  | _fuel + 1, .sArr _, .obj _ => none
  | fuel + 1, .sObj fields, .obj entries =>
      (validateFields (validateF fuel) entries fields).map .obj
  | _fuel + 1, .sObj _, .null => none
  | _fuel + 1, .sObj _, .bool _ => none
  | _fuel + 1, .sObj _, .int _ => none
  | _fuel + 1, .sObj _, .str _ => none
  | _fuel + 1, .sObj _, .arr _ => none
  | fuel + 1, .sUnion ss, v => validateUnion (validateF fuel) v ss

theorem validateList_sound {validate : Value -> Option Value} {s : Schema}
    (hval : ∀ v v', validate v = some v' -> Conform s v') :
    ∀ {vs out}, validateList validate vs = some out -> ∀ v, v ∈ out -> Conform s v := by
  intro vs
  induction vs with
  | nil =>
      intro out h v hv
      simp [validateList] at h
      subst h
      simp at hv
  | cons head tail ih =>
      intro out h
      simp only [validateList] at h
      cases hv : validate head with
      | none => rw [hv] at h; simp at h
      | some x =>
          rw [hv] at h
          cases ht : validateList validate tail with
          | none => rw [ht] at h; simp at h
          | some xs =>
              rw [ht] at h
              injection h with h'
              subst h'
              intro v hv2
              cases hv2 with
              | head => exact hval head x hv
              | tail _ hmem => exact ih ht v hmem

theorem validateFields_keys {validate : Schema -> Value -> Option Value}
    {entries : List (String × Value)} :
    ∀ {fields out}, validateFields validate entries fields = some out ->
      ∀ {k v}, (k, v) ∈ out -> ∃ raw, lookup k entries = some raw := by
  intro fields
  induction fields with
  | nil =>
      intro out h k v hv
      simp [validateFields] at h
      subst h
      simp at hv
  | cons head rest ih =>
      cases head with
      | mk name sf =>
          cases sf with
          | mk s opt =>
              intro out h k v hv
              cases ht : validateFields validate entries rest with
              | none => simp [validateFields, ht] at h
              | some tail =>
                  cases hl : lookup name entries with
                  | some raw =>
                      cases hvv : validate s raw with
                      | none => simp [validateFields, ht, hl, hvv] at h
                      | some x =>
                          have hout : out = (name, x) :: tail := by
                            simp [validateFields, ht, hl, hvv] at h
                            exact h.symm
                          subst hout
                          cases hv with
                          | head => exact ⟨raw, hl⟩
                          | tail _ hmem => exact ih ht hmem
                  | none =>
                      cases opt with
                      | true =>
                          have hout : out = tail := by
                            simp [validateFields, ht, hl] at h
                            exact h.symm
                          subst hout
                          exact ih ht hv
                      | false => simp [validateFields, ht, hl] at h

theorem validateFields_sound {validate : Schema -> Value -> Option Value}
    {entries : List (String × Value)} :
    ∀ {fields : List (String × Schema × Bool)},
      NoDupKeys fields ->
      (∀ f, f ∈ fields -> ∀ v v', validate f.2.1 v = some v' -> Conform f.2.1 v') ->
      ∀ {out}, validateFields validate entries fields = some out ->
        FieldsConform fields out ∧
          ∀ k v, (k, v) ∈ out -> ∃ s opt, (k, s, opt) ∈ fields := by
  intro fields
  induction fields with
  | nil =>
      intro _ _ out h
      simp [validateFields] at h
      subst h
      exact ⟨FieldsConform.nil, by intro k v hv; simp at hv⟩
  | cons head rest ih =>
      cases head with
      | mk name sf =>
          cases sf with
          | mk s opt =>
              intro hu hval out h
              have hna : ∀ sk ok, (name, sk, ok) ∉ rest := by
                cases hu with
                | cons hna _ => exact hna
              have hrest : NoDupKeys rest := by
                cases hu with
                | cons _ hrest => exact hrest
              have hne : ∀ k sk ok, (k, sk, ok) ∈ rest -> k ≠ name := by
                intro k sk ok hk hkk
                exact hna sk ok (hkk ▸ hk)
              have hval' : ∀ f, f ∈ rest -> ∀ v v',
                  validate f.2.1 v = some v' -> Conform f.2.1 v' :=
                fun f hf v v' hv => hval f (List.Mem.tail _ hf) v v' hv
              cases ht : validateFields validate entries rest with
              | none => simp [validateFields, ht] at h
              | some tail =>
                  obtain ⟨ihf, ihs⟩ := ih hrest hval' ht
                  cases hl : lookup name entries with
                  | some raw =>
                      cases hv : validate s raw with
                      | none => simp [validateFields, ht, hl, hv] at h
                      | some x =>
                          have hout : out = (name, x) :: tail := by
                            simp [validateFields, ht, hl, hv] at h
                            exact h.symm
                          subst hout
                          constructor
                          · refine FieldsConform.present (List.Mem.head tail) ?_ ?_
                            · exact hval (name, s, opt) (List.Mem.head rest) raw x hv
                            · exact FieldsConform_cons ihf hne
                          · intro k v hv2
                            cases hv2 with
                            | head => exact ⟨s, opt, List.Mem.head rest⟩
                            | tail _ hmem =>
                                obtain ⟨s', opt', hm⟩ := ihs k v hmem
                                exact ⟨s', opt', List.Mem.tail _ hm⟩
                  | none =>
                      cases opt with
                      | true =>
                          have hout : out = tail := by
                            simp [validateFields, ht, hl] at h
                            exact h.symm
                          subst hout
                          constructor
                          · refine FieldsConform.absent ?_ ihf
                            intro v hv
                            obtain ⟨raw, hraw⟩ := validateFields_keys ht hv
                            rw [hl] at hraw
                            simp at hraw
                          · intro k v hv2
                            obtain ⟨s', opt', hm⟩ := ihs k v hv2
                            exact ⟨s', opt', List.Mem.tail _ hm⟩
                      | false => simp [validateFields, ht, hl] at h

theorem validateUnion_sound {validate : Schema -> Value -> Option Value}
    (hval : ∀ s, UniqueKeys s -> ∀ v v', validate s v = some v' -> Conform s v')
    {v : Value} :
    ∀ {ss v'}, (∀ s, s ∈ ss -> UniqueKeys s) ->
      validateUnion validate v ss = some v' ->
      ∃ s, s ∈ ss ∧ Conform s v' := by
  intro ss
  induction ss with
  | nil => intro _ v' h; simp [validateUnion] at h
  | cons s rest ih =>
      intro v' hu h
      simp only [validateUnion] at h
      cases hv : validate s v with
      | none =>
          rw [hv] at h
          obtain ⟨s', hm, hc⟩ := ih (fun t ht => hu t (List.Mem.tail _ ht)) h
          exact ⟨s', List.Mem.tail _ hm, hc⟩
      | some x =>
          rw [hv] at h
          injection h with h'
          subst h'
          exact ⟨s, List.Mem.head rest, hval s (hu s (List.Mem.head rest)) v x hv⟩

theorem validateF_sound : ∀ {fuel : Nat} {s : Schema} {v v' : Value},
    UniqueKeys s -> validateF fuel s v = some v' -> Conform s v' := by
  intro fuel
  induction fuel with
  | zero => intro s v v' _ h; simp [validateF] at h
  | succ fuel ih =>
      intro s v v' hu h
      cases s with
      | sNull =>
          cases v with
          | null =>
              simp only [validateF, Option.some.injEq] at h
              subst h
              exact Conform.cNull
          | bool _ => simp [validateF] at h
          | int _ => simp [validateF] at h
          | str _ => simp [validateF] at h
          | arr _ => simp [validateF] at h
          | obj _ => simp [validateF] at h
      | sBool =>
          cases v with
          | null => simp [validateF] at h
          | bool b =>
              simp only [validateF, Option.some.injEq] at h
              subst h
              exact Conform.cBool b
          | int _ => simp [validateF] at h
          | str _ => simp [validateF] at h
          | arr _ => simp [validateF] at h
          | obj _ => simp [validateF] at h
      | sInt lo hi =>
          cases v with
          | null => simp [validateF] at h
          | bool _ => simp [validateF] at h
          | int n =>
              simp only [validateF] at h
              split at h
              · injection h with h'
                subst h'
                exact Conform.cInt (intOk_lo ‹intOk lo hi n = true›)
                  (intOk_hi ‹intOk lo hi n = true›)
              · simp at h
          | str _ => simp [validateF] at h
          | arr _ => simp [validateF] at h
          | obj _ => simp [validateF] at h
      | sStr =>
          cases v with
          | null => simp [validateF] at h
          | bool _ => simp [validateF] at h
          | int _ => simp [validateF] at h
          | str s0 =>
              simp only [validateF, Option.some.injEq] at h
              subst h
              exact Conform.cStr s0
          | arr _ => simp [validateF] at h
          | obj _ => simp [validateF] at h
      | sLit expected =>
          cases v with
          | null => simp [validateF] at h
          | bool _ => simp [validateF] at h
          | int _ => simp [validateF] at h
          | str s0 =>
              simp only [validateF] at h
              split at h
              · injection h with h'
                subst h'
                rw [‹s0 = expected›]
                exact Conform.cLit expected
              · simp at h
          | arr _ => simp [validateF] at h
          | obj _ => simp [validateF] at h
      | sArr item =>
          cases hu with
          | uArr hu' =>
              cases v with
              | null => simp [validateF] at h
              | bool _ => simp [validateF] at h
              | int _ => simp [validateF] at h
              | str _ => simp [validateF] at h
              | arr vs =>
                  cases hl : validateList (validateF fuel item) vs with
                  | none => simp [validateF, hl] at h
                  | some out =>
                      simp [validateF, hl] at h
                      subst h
                      exact Conform.cArr
                        (validateList_sound (fun x y hxy => ih hu' hxy) hl)
              | obj _ => simp [validateF] at h
      | sObj fields =>
          cases hu with
          | uObj hnd hsub =>
              cases v with
              | null => simp [validateF] at h
              | bool _ => simp [validateF] at h
              | int _ => simp [validateF] at h
              | str _ => simp [validateF] at h
              | arr _ => simp [validateF] at h
              | obj entries =>
                  cases hf : validateFields (validateF fuel) entries fields with
                  | none => simp [validateF, hf] at h
                  | some out =>
                      simp [validateF, hf] at h
                      subst h
                      obtain ⟨hfc, hstrip⟩ := validateFields_sound hnd
                        (fun f hf x y hxy => ih (hsub f hf) hxy) hf
                      exact Conform.cObj (UniqueKeys.uObj hnd hsub) hfc hstrip
      | sUnion ss =>
          cases hu with
          | uUnion hu' =>
              simp only [validateF] at h
              obtain ⟨s0, hm, hc⟩ := validateUnion_sound
                (fun t ht x y hxy => ih ht hxy) hu' h
              exact Conform.cUnion hm hc

inductive Access where
  | public_ : Access
  | required : Access

def dispatchF (fuel : Nat) (access : Access) (granted : Bool) (s : Schema)
    (v : Value) : Option Value :=
  if (match access with
      | .public_ => true
      | .required => granted) then
    validateF fuel s v
  else
    none

theorem dispatch_gate {fuel : Nat} {access : Access} {granted : Bool}
    {s : Schema} {v v' : Value}
    (hu : UniqueKeys s)
    (h : dispatchF fuel access granted s v = some v') :
    (access = .public_ ∨ granted = true) ∧ Conform s v' := by
  unfold dispatchF at h
  cases access with
  | public_ =>
      simp at h
      exact ⟨Or.inl rfl, validateF_sound hu h⟩
  | required =>
      by_cases hg : granted = true
      · subst hg
        simp at h
        exact ⟨Or.inr rfl, validateF_sound hu h⟩
      · have hf : granted = false := by
          cases granted with
          | true => exact absurd rfl hg
          | false => rfl
        subst hf
        simp at h

#print axioms validateF_sound
#print axioms dispatch_gate

end BackendModel
