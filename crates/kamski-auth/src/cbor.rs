//! Minimal CBOR decoder for the WebAuthn subset: definite-length
//! unsigned/negative integers, byte and text strings, arrays, maps,
//! booleans, and null. Everything else — indefinite lengths, floats,
//! tags, other simple values — is rejected, as are trailing bytes,
//! deep nesting, and oversized inputs. This decodes attestation
//! objects for inspection; it is not a general CBOR library.

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Cbor {
    UInt(u64),
    NInt(i64),
    Bytes(Vec<u8>),
    Text(String),
    Array(Vec<Cbor>),
    Map(Vec<(Cbor, Cbor)>),
    Bool(bool),
    Null,
}

const MAX_DEPTH: usize = 16;
const MAX_INPUT: usize = 256 * 1024;

pub(crate) fn decode(input: &[u8]) -> Result<Cbor, String> {
    let (value, consumed) = decode_prefix(input)?;
    if consumed != input.len() {
        return Err("trailing bytes after the CBOR value".to_string());
    }
    Ok(value)
}

/// Decode one value from the front of `input`, answering how many
/// bytes it occupied. Authenticator data carries the COSE public
/// key as a CBOR prefix followed by optional extensions.
pub(crate) fn decode_prefix(input: &[u8]) -> Result<(Cbor, usize), String> {
    if input.len() > MAX_INPUT {
        return Err(format!(
            "input is {} bytes, over the {MAX_INPUT}-byte limit",
            input.len()
        ));
    }
    let mut reader = Reader { input, pos: 0 };
    let value = reader.value(0)?;
    Ok((value, reader.pos))
}

struct Reader<'a> {
    input: &'a [u8],
    pos: usize,
}

impl Reader<'_> {
    fn byte(&mut self) -> Result<u8, String> {
        let byte = self
            .input
            .get(self.pos)
            .copied()
            .ok_or_else(|| "unexpected end of CBOR input".to_string())?;
        self.pos += 1;
        Ok(byte)
    }

    fn take(&mut self, len: usize) -> Result<&[u8], String> {
        let end = self
            .pos
            .checked_add(len)
            .filter(|end| *end <= self.input.len())
            .ok_or_else(|| "CBOR length exceeds the input".to_string())?;
        let slice = &self.input[self.pos..end];
        self.pos = end;
        Ok(slice)
    }

    /// The argument of a head byte: the value itself for major types
    /// 0/1, a length for the rest. Indefinite lengths (31) and the
    /// reserved values 28–30 are rejected.
    fn argument(&mut self, additional: u8) -> Result<u64, String> {
        match additional {
            0..=23 => Ok(u64::from(additional)),
            24 => Ok(u64::from(self.byte()?)),
            25 => Ok(u64::from(u16::from_be_bytes(
                self.take(2)?.try_into().expect("two bytes"),
            ))),
            26 => Ok(u64::from(u32::from_be_bytes(
                self.take(4)?.try_into().expect("four bytes"),
            ))),
            27 => Ok(u64::from_be_bytes(
                self.take(8)?.try_into().expect("eight bytes"),
            )),
            _ => Err("indefinite or reserved CBOR length".to_string()),
        }
    }

    fn length(&mut self, additional: u8) -> Result<usize, String> {
        let length = self.argument(additional)?;
        usize::try_from(length).map_err(|_| "CBOR length is too large".to_string())
    }

    fn value(&mut self, depth: usize) -> Result<Cbor, String> {
        if depth > MAX_DEPTH {
            return Err("CBOR nesting is too deep".to_string());
        }
        let head = self.byte()?;
        let (major, additional) = (head >> 5, head & 0x1f);
        match major {
            0 => Ok(Cbor::UInt(self.argument(additional)?)),
            1 => {
                let n = self.argument(additional)?;
                i64::try_from(n)
                    .map(|n| Cbor::NInt(-1 - n))
                    .map_err(|_| "CBOR negative integer is too large".to_string())
            }
            2 => {
                let len = self.length(additional)?;
                Ok(Cbor::Bytes(self.take(len)?.to_vec()))
            }
            3 => {
                let len = self.length(additional)?;
                let bytes = self.take(len)?;
                String::from_utf8(bytes.to_vec())
                    .map(Cbor::Text)
                    .map_err(|_| "CBOR text string is not UTF-8".to_string())
            }
            4 => {
                let len = self.length(additional)?;
                let mut items = Vec::new();
                for _ in 0..len {
                    items.push(self.value(depth + 1)?);
                }
                Ok(Cbor::Array(items))
            }
            5 => {
                let len = self.length(additional)?;
                let mut entries = Vec::new();
                for _ in 0..len {
                    let key = self.value(depth + 1)?;
                    let value = self.value(depth + 1)?;
                    entries.push((key, value));
                }
                Ok(Cbor::Map(entries))
            }
            7 => match additional {
                20 => Ok(Cbor::Bool(false)),
                21 => Ok(Cbor::Bool(true)),
                22 => Ok(Cbor::Null),
                _ => Err("unsupported CBOR simple or float value".to_string()),
            },
            _ => Err("unsupported CBOR major type".to_string()),
        }
    }
}
