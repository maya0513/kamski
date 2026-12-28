///|
/// Bounded in-memory key-value store (SPEC S-02): capacity zero is a
/// declaration error, overflow evicts the oldest entry, and values
/// are copied in and out so a retained reference cannot mutate the
/// store (X-05).
pub struct MemoryKv {
  capacity : Int32
  entries : Ref[Array[(String, @json.Json)]]
}

///|
pub fn MemoryKv::new(
  capacity : Int32,
) -> Result[MemoryKv, @validation.DeclarationError] {
  if capacity <= 0 {
    return Err(
      decl_error(
        "invalid_capacity",
        "memory kv",
        "capacity must be positive, got \{capacity}",
        "declare a capacity of at least 1",
      ),
    )
  }
  Ok({ capacity, entries: { val: [], }, })
}

///|
pub fn MemoryKv::scope(_self : MemoryKv) -> Scope {
  Process
}

///|
pub fn MemoryKv::length(self : MemoryKv) -> Int32 {
  self.entries.val.length()
}

///|
pub fn MemoryKv::get(self : MemoryKv, key : String) -> @json.Json? {
  for (entry_key, value) in self.entries.val {
    if entry_key == key {
      return Some(@validation.clone_json(value))
    }
  }
  None
}

///|
/// Inserts or replaces. Replacing makes the entry the newest;
/// inserting beyond capacity evicts the oldest entry.
pub fn MemoryKv::put(self : MemoryKv, key : String, value : @json.Json) -> Unit {
  let entries = self.entries.val
  let mut existing : Int32? = None
  for i, (entry_key, _) in entries {
    if entry_key == key {
      existing = Some(i)
    }
  }
  if existing is Some(i) {
    ignore(entries.remove(i))
  }
  entries.push((key, @validation.clone_json(value)))
  while entries.length() > self.capacity {
    ignore(entries.remove(0))
  }
}

///|
pub fn MemoryKv::delete(self : MemoryKv, key : String) -> Bool {
  let entries = self.entries.val
  for i, (entry_key, _) in entries {
    if entry_key == key {
      ignore(entries.remove(i))
      return true
    }
  }
  false
}
