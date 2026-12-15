import SerializerProofs
import BackendProofs

def jsonString (value : String) : String :=
  "\"" ++ value ++ "\""

def boolJson (value : Bool) : String :=
  if value then "true" else "false"

def optIntJson : Option Int -> String
  | none => "null"
  | some value => toString value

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

partial def backendValueJson : BackendModel.Value -> String
  | .null => "null"
  | .bool value => boolJson value
  | .int value => toString value
  | .str value => jsonString value
  | .arr values =>
      "[" ++ String.intercalate "," (values.map backendValueJson) ++ "]"
  | .obj entries =>
      "{" ++
        String.intercalate ","
          (entries.map fun entry => jsonString entry.1 ++ ":" ++ backendValueJson entry.2) ++
        "}"

partial def schemaJson : BackendModel.Schema -> String
  | .sNull => "{\"kind\":\"null\"}"
  | .sBool => "{\"kind\":\"bool\"}"
  | .sInt lo hi =>
      "{\"kind\":\"int\",\"lo\":" ++ optIntJson lo ++ ",\"hi\":" ++ optIntJson hi ++ "}"
  | .sStr => "{\"kind\":\"str\"}"
  | .sLit expected => "{\"kind\":\"lit\",\"value\":" ++ jsonString expected ++ "}"
  | .sArr item => "{\"kind\":\"arr\",\"item\":" ++ schemaJson item ++ "}"
  | .sObj fields =>
      "{\"kind\":\"obj\",\"fields\":[" ++
        String.intercalate ","
          (fields.map fun field =>
            "{\"name\":" ++ jsonString field.1 ++ ",\"schema\":" ++ schemaJson field.2.1 ++
              ",\"optional\":" ++ boolJson field.2.2 ++ "}") ++
        "]}"
  | .sUnion options =>
      "{\"kind\":\"union\",\"options\":[" ++
        String.intercalate "," (options.map schemaJson) ++ "]}"

def expectedJson : Option BackendModel.Value -> String
  | none => "{\"ok\":false}"
  | some value => "{\"ok\":true,\"value\":" ++ backendValueJson value ++ "}"

def validateCaseJson (entry : BackendModel.Schema × BackendModel.Value) : String :=
  "{\"schema\":" ++ schemaJson entry.1 ++ ",\"value\":" ++ backendValueJson entry.2 ++
    ",\"fuel\":64,\"expected\":" ++
    expectedJson (BackendModel.validateF 64 entry.1 entry.2) ++ "}"

def dispatchCaseJson
    (entry : BackendModel.Access × Bool × BackendModel.Schema × BackendModel.Value) : String :=
  let access := match entry.1 with
    | .public_ => "public"
    | .required => "required"
  "{\"access\":" ++ jsonString access ++ ",\"granted\":" ++ boolJson entry.2.1 ++
    ",\"schema\":" ++ schemaJson entry.2.2.1 ++ ",\"value\":" ++
    backendValueJson entry.2.2.2 ++ ",\"fuel\":64,\"expected\":" ++
    expectedJson
      (BackendModel.dispatchF 64 entry.1 entry.2.1 entry.2.2.1 entry.2.2.2) ++ "}"

def serializerCases : List SerializerModel.Value :=
  [ .leaf 0
  , .leaf 42
  , .node (.leaf 1) (.leaf 2)
  , .node (.node (.leaf 1) (.leaf 2)) (.leaf 3)
  , .node (.leaf 1) (.node (.leaf 2) (.node (.leaf 3) (.leaf 4)))
  , .node (.node (.node (.leaf 5) (.leaf 6)) (.leaf 7)) (.node (.leaf 8) (.leaf 9))
  ]

def validateCases : List (BackendModel.Schema × BackendModel.Value) :=
  [ (.sNull, .null)
  , (.sNull, .bool true)
  , (.sBool, .bool false)
  , (.sBool, .str "yes")
  , (.sInt (some 0) (some 150), .int 42)
  , (.sInt (some 0) (some 150), .int (-1))
  , (.sInt (some 0) (some 150), .int 151)
  , (.sInt none none, .int (-7))
  , (.sInt (some 10) none, .int 10)
  , (.sStr, .str "mina")
  , (.sStr, .int 3)
  , (.sLit "admin", .str "admin")
  , (.sLit "admin", .str "member")
  , (.sArr (.sInt none none), .arr [.int 1, .int 2, .int 3])
  , (.sArr (.sInt none none), .arr [.int 1, .str "two"])
  , (.sArr .sStr, .arr [])
  , ( .sObj [("name", .sStr, false), ("age", .sInt (some 0) (some 150), true)]
    , .obj [("name", .str "Mina"), ("extra", .bool true)] )
  , ( .sObj [("name", .sStr, false), ("age", .sInt (some 0) (some 150), true)]
    , .obj [("name", .str "Mina"), ("age", .int 30)] )
  , ( .sObj [("name", .sStr, false), ("age", .sInt (some 0) (some 150), true)]
    , .obj [("age", .int 30)] )
  , ( .sObj [("name", .sStr, false), ("age", .sInt (some 0) (some 150), true)]
    , .obj [("name", .str "Mina"), ("age", .int 200)] )
  , (.sUnion [.sLit "admin", .sInt none none], .str "admin")
  , (.sUnion [.sLit "admin", .sInt none none], .int 7)
  , (.sUnion [.sLit "admin", .sInt none none], .str "member")
  , ( .sObj [("tags", .sArr .sStr, false), ("owner", .sObj [("id", .sInt none none, false)], false)]
    , .obj [("tags", .arr [.str "a", .str "b"]), ("owner", .obj [("id", .int 9)])] )
  ]

def dispatchCases :
    List (BackendModel.Access × Bool × BackendModel.Schema × BackendModel.Value) :=
  [ (.public_, false, .sStr, .str "open")
  , (.required, true, .sStr, .str "member")
  , (.required, false, .sStr, .str "member")
  , (.required, true, .sInt (some 0) none, .int (-1))
  , (.public_, true, .sLit "admin", .str "member")
  ]

def main : IO Unit :=
  IO.println
    ("{\"serializer\":[" ++ String.intercalate "," (serializerCases.map serializerCaseJson) ++
      "],\"validate\":[" ++ String.intercalate "," (validateCases.map validateCaseJson) ++
      "],\"dispatch\":[" ++ String.intercalate "," (dispatchCases.map dispatchCaseJson) ++ "]}")
