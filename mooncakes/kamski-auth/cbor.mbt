/// A CBOR decoder for the WebAuthn subset only (A-20): definite
/// length integers, byte strings, text strings, arrays, maps,
/// booleans, and null. Indefinite lengths, floats, tags, trailing
/// bytes, deep nesting, and oversized input are rejected, never
/// interpreted.

///|
pub(all) enum CborValue {
  CborInt(Int64)
  CborBytes(Bytes)
  CborText(String)
  CborArray(Array[CborValue])
  CborMap(Array[(CborValue, CborValue)])
  CborBool(Bool)
  CborNull
}

///|
pub fn CborValue::map_get(self : CborValue, key : CborValue) -> CborValue? {
  match self {
    CborMap(entries) => {
      for (entry_key, value) in entries {
        if cbor_equal(entry_key, key) {
          return Some(value)
        }
      }
      None
    }
    _ => None
  }
}

///|
pub fn CborValue::as_int(self : CborValue) -> Int64? {
  match self {
    CborInt(value) => Some(value)
    _ => None
  }
}

///|
pub fn CborValue::as_bytes(self : CborValue) -> Bytes? {
  match self {
    CborBytes(value) => Some(value)
    _ => None
  }
}

///|
pub fn CborValue::as_text(self : CborValue) -> String? {
  match self {
    CborText(value) => Some(value)
    _ => None
  }
}

///|
fn cbor_equal(a : CborValue, b : CborValue) -> Bool {
  match (a, b) {
    (CborInt(x), CborInt(y)) => x == y
    (CborText(x), CborText(y)) => x == y
    (CborBool(x), CborBool(y)) => x == y
    (CborNull, CborNull) => true
    (CborBytes(x), CborBytes(y)) => @backend.constant_time_equal(x, y)
    _ => false
  }
}

///|
priv struct CborReader {
  data : Bytes
  pos : Ref[Int32]
}

///|
fn CborReader::byte(self : CborReader) -> Int32? {
  if self.pos.val >= self.data.length() {
    None
  } else {
    let value = self.data[self.pos.val].to_int()
    self.pos.val += 1
    Some(value)
  }
}

///|
fn CborReader::take(self : CborReader, count : Int64) -> Bytes? {
  if count < 0L || count > 1048576L {
    return None
  }
  let n = count.to_int()
  if self.pos.val + n > self.data.length() {
    return None
  }
  let out : Array[Byte] = []
  for i in 0..<n {
    out.push(self.data[self.pos.val + i])
  }
  self.pos.val += n
  Some(Bytes::from_array(out[:]))
}

///|
fn CborReader::argument(self : CborReader, info : Int32) -> Int64? {
  if info < 24 {
    Some(info.to_int64())
  } else if info == 24 {
    self.byte().map(fn(b) { b.to_int64() })
  } else if info == 25 {
    guard self.byte() is Some(hi) else { return None }
    guard self.byte() is Some(lo) else { return None }
    Some((hi * 256 + lo).to_int64())
  } else if info == 26 || info == 27 {
    let count = if info == 26 { 4 } else { 8 }
    let mut value : Int64 = 0L
    for _ in 0..<count {
      guard self.byte() is Some(byte) else { return None }
      if value > 0x00ffffffffffffffL {
        return None
      }
      value = value * 256L + byte.to_int64()
    }
    Some(value)
  } else {
    // 28-30 reserved, 31 indefinite: both rejected (A-20).
    None
  }
}

///|
fn CborReader::value(self : CborReader, depth : Int32) -> CborValue? {
  if depth > 16 {
    return None
  }
  guard self.byte() is Some(initial) else { return None }
  let major = initial / 32
  let info = initial % 32
  match major {
    0 => self.argument(info).map(fn(n) { CborInt(n) })
    1 => self.argument(info).map(fn(n) { CborInt(-1L - n) })
    2 => {
      guard self.argument(info) is Some(length) else { return None }
      self.take(length).map(fn(bytes) { CborBytes(bytes) })
    }
    3 => {
      guard self.argument(info) is Some(length) else { return None }
      guard self.take(length) is Some(bytes) else { return None }
      let text = @utf8.decode(bytes) catch { _ => return None }
      Some(CborText(text))
    }
    4 => {
      guard self.argument(info) is Some(length) else { return None }
      if length > 1024L {
        return None
      }
      let items : Array[CborValue] = []
      for _ in 0..<length.to_int() {
        guard self.value(depth + 1) is Some(item) else { return None }
        items.push(item)
      }
      Some(CborArray(items))
    }
    5 => {
      guard self.argument(info) is Some(length) else { return None }
      if length > 1024L {
        return None
      }
      let entries : Array[(CborValue, CborValue)] = []
      for _ in 0..<length.to_int() {
        guard self.value(depth + 1) is Some(key) else { return None }
        guard self.value(depth + 1) is Some(entry_value) else { return None }
        entries.push((key, entry_value))
      }
      Some(CborMap(entries))
    }
    7 =>
      match info {
        20 => Some(CborBool(false))
        21 => Some(CborBool(true))
        22 => Some(CborNull)
        _ => None
      }
    _ => None
  }
}

///|
/// Decodes exactly one CBOR value; trailing bytes reject the whole
/// input (A-20).
pub fn cbor_decode(data : Bytes) -> CborValue? {
  if data.length() > 1048576 {
    return None
  }
  let reader : CborReader = { data, pos: { val: 0, }, }
  guard reader.value(0) is Some(value) else { return None }
  if reader.pos.val != data.length() {
    None
  } else {
    Some(value)
  }
}
