use crate::error::MessageParseError;
use crate::format::{DateStyle, NumberStyle};
use crate::message::{Message, MessageFormat, Part};

pub(crate) struct Parser<'a> {
    pub(crate) src: &'a str,
    pub(crate) pos: usize,
}

pub(crate) type ParseResult<T> = Result<T, MessageParseError>;

pub(crate) fn parse(source: &str, format: MessageFormat) -> ParseResult<Message> {
    let mut parser = Parser {
        src: source,
        pos: 0,
    };
    match format {
        MessageFormat::Icu => parser.parse_message(false, false),
        MessageFormat::Simple => parser.parse_simple(),
    }
}

impl<'a> Parser<'a> {
    pub(crate) fn error(&self, message: impl Into<String>) -> MessageParseError {
        MessageParseError::new(self.pos, message)
    }

    pub(crate) fn peek(&self) -> Option<char> {
        self.src[self.pos..].chars().next()
    }

    pub(crate) fn bump(&mut self) -> Option<char> {
        let ch = self.peek()?;
        self.pos += ch.len_utf8();
        Some(ch)
    }

    pub(crate) fn skip_whitespace(&mut self) {
        while matches!(self.peek(), Some(c) if c.is_whitespace()) {
            self.bump();
        }
    }

    /// Simple format: `{name}` substitution, `{{`/`}}` for literal braces.
    fn parse_simple(&mut self) -> ParseResult<Message> {
        let mut parts = Vec::new();
        let mut text = String::new();
        while let Some(ch) = self.peek() {
            match ch {
                '{' if self.src[self.pos..].starts_with("{{") => {
                    text.push('{');
                    self.pos += 2;
                }
                '}' if self.src[self.pos..].starts_with("}}") => {
                    text.push('}');
                    self.pos += 2;
                }
                '{' => {
                    self.bump();
                    let name = self.parse_name()?;
                    self.skip_whitespace();
                    if self.bump() != Some('}') {
                        return Err(self.error(format!(
                            "simple message placeholder {{{name} is not closed; \
                             write {{{name}}} or escape a literal brace as {{{{"
                        )));
                    }
                    if !text.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut text)));
                    }
                    parts.push(Part::Arg(name));
                }
                '}' => {
                    return Err(self.error(
                        "unmatched '}' in simple message; escape a literal \
                         brace as }}",
                    ));
                }
                _ => {
                    text.push(ch);
                    self.bump();
                }
            }
        }
        if !text.is_empty() {
            parts.push(Part::Text(text));
        }
        Ok(Message { parts })
    }

    /// Parse until end of input (top level) or the closing `}` of a branch.
    /// `in_plural` enables `#`; `nested` means a closing brace ends us.
    pub(crate) fn parse_message(&mut self, in_plural: bool, nested: bool) -> ParseResult<Message> {
        let mut parts = Vec::new();
        let mut text = String::new();
        loop {
            match self.peek() {
                None => {
                    if nested {
                        return Err(self.error("message ends inside a branch; close it with '}'"));
                    }
                    break;
                }
                Some('}') => {
                    if !nested {
                        return Err(self.error("unmatched '}'; quote it as '}' or remove it"));
                    }
                    self.bump();
                    break;
                }
                Some('{') => {
                    if !text.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut text)));
                    }
                    parts.push(self.parse_argument(in_plural)?);
                }
                Some('#') if in_plural => {
                    if !text.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut text)));
                    }
                    self.bump();
                    parts.push(Part::Pound);
                }
                Some('\'') => self.parse_apostrophe(&mut text),
                Some(ch) => {
                    text.push(ch);
                    self.bump();
                }
            }
        }
        if !text.is_empty() {
            parts.push(Part::Text(text));
        }
        Ok(Message { parts })
    }

    /// ICU apostrophe quoting: `''` is a literal `'`, `'{...}'` quotes
    /// syntax characters literally, a lone `'` before other text is literal.
    fn parse_apostrophe(&mut self, text: &mut String) {
        let rest = &self.src[self.pos..];
        if rest.starts_with("''") {
            text.push('\'');
            self.pos += 2;
            return;
        }
        let next = rest[1..].chars().next();
        if !matches!(next, Some('{' | '}' | '#' | '|')) {
            text.push('\'');
            self.pos += 1;
            return;
        }
        // Quoted literal until the next single apostrophe ('' escapes).
        self.pos += 1;
        loop {
            match self.peek() {
                None => break, // unterminated quote runs to end, as in ICU
                Some('\'') if self.src[self.pos..].starts_with("''") => {
                    text.push('\'');
                    self.pos += 2;
                }
                Some('\'') => {
                    self.pos += 1;
                    break;
                }
                Some(ch) => {
                    text.push(ch);
                    self.bump();
                }
            }
        }
    }

    fn parse_name(&mut self) -> ParseResult<String> {
        self.skip_whitespace();
        let start = self.pos;
        while matches!(self.peek(), Some(c) if c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-')
        {
            self.bump();
        }
        if self.pos == start {
            return Err(self.error("expected an argument name after '{'; write e.g. {name}"));
        }
        Ok(self.src[start..self.pos].to_string())
    }

    pub(crate) fn parse_word(&mut self) -> String {
        self.skip_whitespace();
        let start = self.pos;
        while matches!(self.peek(), Some(c) if c.is_ascii_alphabetic()) {
            self.bump();
        }
        self.src[start..self.pos].to_string()
    }

    /// Read a style token up to `}` (styles contain no braces in the subset).
    fn parse_style_text(&mut self) -> ParseResult<String> {
        let start = self.pos;
        while let Some(ch) = self.peek() {
            if ch == '}' {
                break;
            }
            if ch == '{' {
                return Err(self.error(
                    "unexpected '{' inside an argument style; close the \
                     argument with '}' first",
                ));
            }
            self.bump();
        }
        if self.peek().is_none() {
            return Err(self.error("argument is not closed; add '}'"));
        }
        Ok(self.src[start..self.pos].trim().to_string())
    }

    fn parse_argument(&mut self, in_plural: bool) -> ParseResult<Part> {
        self.bump(); // '{'
        let name = self.parse_name()?;
        self.skip_whitespace();
        match self.peek() {
            Some('}') => {
                self.bump();
                Ok(Part::Arg(name))
            }
            Some(',') => {
                self.bump();
                let kind = self.parse_word();
                self.skip_whitespace();
                match kind.as_str() {
                    "number" => {
                        let style = self.parse_number_style()?;
                        Ok(Part::Number(name, style))
                    }
                    "date" | "time" => {
                        let style = self.parse_date_style(&kind)?;
                        Ok(Part::Date(name, kind == "time", style))
                    }
                    "plural" | "selectordinal" => self.parse_plural(name, kind == "selectordinal"),
                    "select" => self.parse_select(name, in_plural),
                    "" => Err(self.error(format!(
                        "expected a format type after '{{{name},'; use number, \
                         date, time, plural, selectordinal, or select"
                    ))),
                    other => Err(self.error(format!(
                        "unknown format type {other:?} for argument {name:?}; \
                         use number, date, time, plural, selectordinal, or select"
                    ))),
                }
            }
            _ => Err(self.error(format!(
                "argument {{{name} is not closed; write {{{name}}} or \
                     {{{name}, number}}"
            ))),
        }
    }

    fn parse_number_style(&mut self) -> ParseResult<NumberStyle> {
        self.skip_whitespace();
        if self.peek() == Some('}') {
            self.bump();
            return Ok(NumberStyle::Decimal);
        }
        if self.bump() != Some(',') {
            return Err(self.error("expected ',' or '}' after number"));
        }
        let style = self.parse_style_text()?;
        self.bump(); // '}'
        parse_number_style_text(&style).ok_or_else(|| {
            self.error(format!(
                "unknown number style {style:?}; use integer, percent, \
                 ::currency/USD, ::percent, or ::integer"
            ))
        })
    }

    fn parse_date_style(&mut self, kind: &str) -> ParseResult<DateStyle> {
        self.skip_whitespace();
        if self.peek() == Some('}') {
            self.bump();
            return Ok(DateStyle::Medium);
        }
        if self.bump() != Some(',') {
            return Err(self.error(format!("expected ',' or '}}' after {kind}")));
        }
        let style = self.parse_style_text()?;
        self.bump(); // '}'
        match style.as_str() {
            "short" => Ok(DateStyle::Short),
            "medium" => Ok(DateStyle::Medium),
            "long" => Ok(DateStyle::Long),
            "full" => Ok(DateStyle::Full),
            _ => Err(self.error(format!(
                "unknown {kind} style {style:?}; use short, medium, long, or full"
            ))),
        }
    }
}

fn parse_number_style_text(style: &str) -> Option<NumberStyle> {
    match style {
        "" => Some(NumberStyle::Decimal),
        "integer" | "::integer" | "::.0" => Some(NumberStyle::Integer),
        "percent" | "::percent" => Some(NumberStyle::Percent),
        _ => {
            let code = style
                .strip_prefix("::currency/")
                .or_else(|| style.strip_prefix("currency/"))?;
            if code.len() == 3 && code.bytes().all(|b| b.is_ascii_alphabetic()) {
                Some(NumberStyle::Currency(code.to_ascii_uppercase()))
            } else {
                None
            }
        }
    }
}
