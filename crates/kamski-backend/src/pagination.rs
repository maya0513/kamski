//! Pagination (spec B-32/B-33): the in-memory page cut, the query
//! declaration with defaults, and the output shape.

use kamski_core::DeclarationError;
use kamski_validation::{Schema, Value, array, coerce_number, number, object, optional};
use serde_json::json;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Page<T> {
    pub items: Vec<T>,
    pub page: usize,
    pub per_page: usize,
    pub total: usize,
    pub total_pages: usize,
}

fn check_positive(name: &str, value: usize) -> Result<(), DeclarationError> {
    if value == 0 {
        return Err(DeclarationError(format!(
            "paginate {name} must be a positive integer, not 0; pages and page \
             sizes count from 1"
        )));
    }
    Ok(())
}

/// Cut one page out of a list the caller already ordered. The input
/// is neither reordered nor mutated; a page past the end answers an
/// empty slice with the requested page echoed and the real totals
/// (spec B-32).
pub fn paginate<T: Clone>(
    items: &[T],
    page: usize,
    per_page: usize,
) -> Result<Page<T>, DeclarationError> {
    check_positive("page", page)?;
    check_positive("perPage", per_page)?;
    let total = items.len();
    let total_pages = total.div_ceil(per_page);
    let start = (page - 1).saturating_mul(per_page);
    let slice = if start >= total {
        Vec::new()
    } else {
        items[start..(start + per_page).min(total)].to_vec()
    };
    Ok(Page {
        items: slice,
        page,
        per_page,
        total,
        total_pages,
    })
}

/// Page numbers after the first: `2..=total_pages`, empty at one page
/// or none (spec B-32).
pub fn extra_page_numbers(total_pages: usize) -> Vec<usize> {
    if total_pages <= 1 {
        Vec::new()
    } else {
        (2..=total_pages).collect()
    }
}

/// The pagination query declaration: defaults and the per-page cap
/// (spec B-33).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pagination {
    pub default_per_page: usize,
    pub max_per_page: usize,
}

impl Default for Pagination {
    fn default() -> Self {
        Pagination {
            default_per_page: 20,
            max_per_page: 100,
        }
    }
}

impl Pagination {
    pub fn new(
        default_per_page: usize,
        max_per_page: usize,
    ) -> Result<Pagination, DeclarationError> {
        let pagination = Pagination {
            default_per_page,
            max_per_page,
        };
        pagination.check()?;
        Ok(pagination)
    }

    fn check(&self) -> Result<(), DeclarationError> {
        if self.default_per_page == 0 || self.max_per_page == 0 {
            return Err(DeclarationError(
                "pagination defaultPerPage and maxPerPage must be positive; \
                 declare page sizes counting from 1"
                    .into(),
            ));
        }
        if self.default_per_page > self.max_per_page {
            return Err(DeclarationError(format!(
                "pagination defaultPerPage {} exceeds maxPerPage {}; the default \
                 must be a page size the declaration itself allows",
                self.default_per_page, self.max_per_page
            )));
        }
        Ok(())
    }

    /// The coerced `page`/`perPage` query fields, to spread into the
    /// query object schema. Bounds are enforced by validation before
    /// the handler runs.
    pub fn query_fields(&self) -> Vec<(&'static str, Schema)> {
        let page = coerce_number()
            .int()
            .and_then(|s| s.min(1.0))
            .expect("pagination page bounds are well-formed");
        let per_page = coerce_number()
            .int()
            .and_then(|s| s.min(1.0))
            .and_then(|s| s.max(self.max_per_page as f64))
            .expect("pagination perPage bounds are well-formed");
        vec![("page", optional(page)), ("perPage", optional(per_page))]
    }

    /// Resolve page/perPage from a validated query value, applying
    /// the declared defaults. Out-of-range values are refused even
    /// when the caller bypassed the query schema.
    pub fn resolve(&self, query: &Value) -> Result<(usize, usize), DeclarationError> {
        self.check()?;
        let read = |name: &str, default: usize| -> Result<usize, DeclarationError> {
            match query.get(name) {
                None | Some(Value::Null) => Ok(default),
                Some(value) => {
                    let number = value.as_f64().ok_or_else(|| {
                        DeclarationError(format!(
                            "pagination {name} must be a positive integer; declare \
                             it with the pagination query fields so validation \
                             refuses malformed values first"
                        ))
                    })?;
                    if number.fract() != 0.0 || number < 1.0 {
                        return Err(DeclarationError(format!(
                            "pagination {name} {number} is not a positive integer; \
                             pages and page sizes count from 1"
                        )));
                    }
                    Ok(number as usize)
                }
            }
        };
        let page = read("page", 1)?;
        let per_page = read("perPage", self.default_per_page)?;
        if per_page > self.max_per_page {
            return Err(DeclarationError(format!(
                "pagination perPage {per_page} exceeds the declared maxPerPage \
                 {}; declare a larger maximum or request a smaller page",
                self.max_per_page
            )));
        }
        Ok((page, per_page))
    }
}

/// The query fields for a pagination declaration (spec B-33).
pub fn pagination_query(pagination: Pagination) -> Vec<(&'static str, Schema)> {
    pagination.query_fields()
}

/// The paginated output shape for an item schema (spec B-33).
pub fn paginated_output(item: Schema) -> Schema {
    let count = number()
        .int()
        .and_then(|s| s.min(0.0))
        .expect("count bounds are well-formed");
    object(vec![
        ("items", array(item)),
        ("page", count.clone()),
        ("perPage", count.clone()),
        ("total", count.clone()),
        ("totalPages", count),
    ])
}

/// Paginate with the declared defaults applied to a validated query
/// value, answering the output shape as a value (spec B-33).
pub fn paginate_query(
    items: &[Value],
    query: &Value,
    pagination: Pagination,
) -> Result<Value, DeclarationError> {
    let (page, per_page) = pagination.resolve(query)?;
    let page = paginate(items, page, per_page)?;
    Ok(json!({
        "items": page.items,
        "page": page.page,
        "perPage": page.per_page,
        "total": page.total,
        "totalPages": page.total_pages,
    }))
}
