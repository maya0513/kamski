import SerializerProofs

partial def serializerValueJson : SerializerModel.Value -> String
  | .leaf n => toString n
  | .node left right =>
      "[" ++ serializerValueJson left ++ "," ++ serializerValueJson right ++ "]"

def tokenJson : SerializerModel.Token -> String
  | .nat n => "[\"nat\"," ++ toString n ++ "]"
  | .node => "[\"node\"]"

partial def serializerDepth : SerializerModel.Value -> Nat
  | .leaf _ => 0
  | .node left right => max (serializerDepth left) (serializerDepth right) + 1

def serializerCaseJson (value : SerializerModel.Value) : String :=
  let fuel := SerializerModel.size value + 1
  let decoded :=
    match SerializerModel.decodeF fuel (SerializerModel.encode value) with
    | none => "null"
    | some (decodedValue, rest) =>
        "{\"value\":" ++ serializerValueJson decodedValue ++ ",\"rest\":[" ++
          String.intercalate "," (rest.map tokenJson) ++ "]}"
  "{\"value\":" ++ serializerValueJson value ++ ",\"tokens\":[" ++
    String.intercalate "," ((SerializerModel.encode value).map tokenJson) ++
    "],\"fuel\":" ++ toString fuel ++ ",\"depth\":" ++ toString (serializerDepth value) ++
    ",\"decoded\":" ++ decoded ++ "}"

def serializerCases : List SerializerModel.Value :=
  [ .leaf 0
  , .leaf 42
  , .node (.leaf 1) (.leaf 2)
  , .node (.node (.leaf 1) (.leaf 2)) (.leaf 3)
  , .node (.leaf 1) (.node (.leaf 2) (.node (.leaf 3) (.leaf 4)))
  , .node (.node (.node (.leaf 5) (.leaf 6)) (.leaf 7)) (.node (.leaf 8) (.leaf 9))
  ]

def main : IO Unit :=
  IO.println
    ("{\"serializer\":[" ++ String.intercalate "," (serializerCases.map serializerCaseJson) ++ "]}")
