///|
/// Memory object store implementation (SPEC S-08).
fn check_object_key(key : String) -> StoreError? {
  if check_non_empty("key", key) is Some(e) {
    return Some(e)
  }
  if key.has_prefix("/") || key.has_suffix("/") || key.contains("//") {
    return Some(
      invalid(
        "key",
        "key \{key} has an empty segment",
        "use hierarchical keys like images/avatar.png",
      ),
    )
  }
  for segment in key.split("/") {
    if segment == ".." || segment == "." {
      return Some(
        invalid(
          "key",
          "key \{key} contains a dot segment",
          "use plain hierarchical keys without . or .. segments",
        ),
      )
    }
  }
  if key.any(fn(c) { c.is_control() }) {
    return Some(
      invalid(
        "key", "key contains a control character", "use printable hierarchical keys",
      ),
    )
  }
  None
}

///|
pub impl ObjectStore for MemoryStore with fn scope(_self) {
  Process
}

///|
pub impl ObjectStore for MemoryStore with fn put(self, key, bytes, content_type) {
  if check_object_key(key) is Some(e) {
    return Err(e)
  }
  if bytes.length().to_int64() > self.max_object_bytes {
    return Err(
      invalid(
        "bytes",
        "object of \{bytes.length()} bytes exceeds the " +
        "\{self.max_object_bytes} byte cap",
        "store a smaller object or raise the declared cap",
      ),
    )
  }
  let objects = self.state.val.objects
  let record : ObjectRecord = { key, bytes, content_type, }
  match find_index(objects, fn(o) { o.key == key }) {
    Some(i) => objects[i] = record
    None => {
      objects.push(record)
      evict_oldest(objects, self.max_entries)
    }
  }
  Ok(())
}

///|
pub impl ObjectStore for MemoryStore with fn get(self, key) {
  if check_object_key(key) is Some(e) {
    return Err(e)
  }
  match find_index(self.state.val.objects, fn(o) { o.key == key }) {
    None => Ok(None)
    Some(i) => Ok(Some(self.state.val.objects[i]))
  }
}

///|
pub impl ObjectStore for MemoryStore with fn delete(self, key) {
  if check_object_key(key) is Some(e) {
    return Err(e)
  }
  let objects = self.state.val.objects
  match find_index(objects, fn(o) { o.key == key }) {
    None => Ok(false)
    Some(i) => {
      ignore(objects.remove(i))
      Ok(true)
    }
  }
}

///|
pub impl ObjectStore for MemoryStore with fn list(self, prefix, cursor, limit) {
  if limit <= 0 {
    return Err(
      invalid(
        "limit",
        "limit must be positive, got \{limit}",
        "list at least one key per page",
      ),
    )
  }
  let keys : Array[String] = []
  for object in self.state.val.objects {
    let after_cursor = match cursor {
      Some(mark) => object.key > mark
      None => true
    }
    if object.key.has_prefix(prefix) && after_cursor {
      keys.push(object.key)
    }
  }
  keys.sort_by(fn(a, b) { a.compare(b) })
  let page = keys[0:if keys.length() > limit { limit } else { keys.length() }]
  let next_cursor = if keys.length() > limit {
    Some(page[page.length() - 1])
  } else {
    None
  }
  Ok({ keys: page.to_owned(), next_cursor, })
}
