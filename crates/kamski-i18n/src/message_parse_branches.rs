use crate::message::{Message, Part, Selector};
use crate::message_parse::{ParseResult, Parser};

impl<'a> Parser<'a> {
    pub(crate) fn parse_plural(&mut self, name: String, ordinal: bool) -> ParseResult<Part> {
        if self.bump() != Some(',') {
            return Err(self.error(format!(
                "expected ',' before the branches of {{{name}, plural, ...}}"
            )));
        }
        self.skip_whitespace();
        let mut offset = 0.0;
        if self.src[self.pos..].starts_with("offset:") {
            self.pos += "offset:".len();
            self.skip_whitespace();
            let start = self.pos;
            while matches!(self.peek(), Some(c) if c.is_ascii_digit()) {
                self.bump();
            }
            let digits = &self.src[start..self.pos];
            offset = digits.parse::<f64>().map_err(|_| {
                self.error("plural offset must be a non-negative integer, e.g. offset:1")
            })?;
        }
        let mut branches: Vec<(Selector, Message)> = Vec::new();
        loop {
            self.skip_whitespace();
            match self.peek() {
                Some('}') => {
                    self.bump();
                    break;
                }
                None => {
                    return Err(
                        self.error(format!("plural argument {name:?} is not closed; add '}}'"))
                    );
                }
                _ => {}
            }
            let selector = if self.peek() == Some('=') {
                self.bump();
                let start = self.pos;
                if self.peek() == Some('-') {
                    self.bump();
                }
                while matches!(self.peek(), Some(c) if c.is_ascii_digit() || c == '.') {
                    self.bump();
                }
                let number = &self.src[start..self.pos];
                let value: f64 = number.parse().map_err(|_| {
                    self.error(format!(
                        "exact plural selector ={number} is not a number; \
                         write e.g. =0 or =1"
                    ))
                })?;
                Selector::Exact(value)
            } else {
                let keyword = self.parse_word();
                match keyword.as_str() {
                    "zero" | "one" | "two" | "few" | "many" | "other" => Selector::Keyword(keyword),
                    "" => {
                        return Err(self.error(format!(
                            "expected a plural selector (zero/one/two/few/many/\
                             other or =N) in argument {name:?}"
                        )));
                    }
                    other => {
                        return Err(self.error(format!(
                            "unknown plural selector {other:?} in argument \
                             {name:?}; use zero, one, two, few, many, other, or =N"
                        )));
                    }
                }
            };
            if branches.iter().any(|(existing, _)| *existing == selector) {
                return Err(self.error(format!(
                    "duplicate plural selector in argument {name:?}; \
                     keep one branch per selector"
                )));
            }
            self.skip_whitespace();
            if self.bump() != Some('{') {
                return Err(self.error(format!(
                    "expected '{{' after the plural selector in argument {name:?}"
                )));
            }
            let branch = self.parse_message(true, true)?;
            branches.push((selector, branch));
        }
        if !branches
            .iter()
            .any(|(s, _)| matches!(s, Selector::Keyword(k) if k == "other"))
        {
            return Err(self.error(format!(
                "plural argument {name:?} has no 'other' branch; add \
                 other {{...}} as the fallback"
            )));
        }
        Ok(Part::Plural {
            name,
            ordinal,
            offset,
            branches,
        })
    }

    pub(crate) fn parse_select(&mut self, name: String, in_plural: bool) -> ParseResult<Part> {
        if self.bump() != Some(',') {
            return Err(self.error(format!(
                "expected ',' before the branches of {{{name}, select, ...}}"
            )));
        }
        let mut branches: Vec<(String, Message)> = Vec::new();
        loop {
            self.skip_whitespace();
            match self.peek() {
                Some('}') => {
                    self.bump();
                    break;
                }
                None => {
                    return Err(
                        self.error(format!("select argument {name:?} is not closed; add '}}'"))
                    );
                }
                _ => {}
            }
            let start = self.pos;
            while matches!(self.peek(), Some(c) if c.is_ascii_alphanumeric() || c == '_' || c == '-')
            {
                self.bump();
            }
            if self.pos == start {
                return Err(self.error(format!(
                    "expected a select selector in argument {name:?}, e.g. \
                     female {{...}} other {{...}}"
                )));
            }
            let selector = self.src[start..self.pos].to_string();
            if branches.iter().any(|(existing, _)| *existing == selector) {
                return Err(self.error(format!(
                    "duplicate select selector {selector:?} in argument \
                     {name:?}; keep one branch per selector"
                )));
            }
            self.skip_whitespace();
            if self.bump() != Some('{') {
                return Err(self.error(format!(
                    "expected '{{' after select selector {selector:?} in \
                     argument {name:?}"
                )));
            }
            let branch = self.parse_message(in_plural, true)?;
            branches.push((selector, branch));
        }
        if !branches.iter().any(|(s, _)| s == "other") {
            return Err(self.error(format!(
                "select argument {name:?} has no 'other' branch; add \
                 other {{...}} as the fallback"
            )));
        }
        Ok(Part::Select { name, branches })
    }
}
