/// Pagination (B-32, B-33). Ordering is the caller's; the input is
/// never mutated. An out-of-range page is an empty slice with the
/// requested page echoed, never clamped and never an error; what an
/// out-of-range page means is the transport's decision.

///|
pub suberror PaginationError {
  InvalidPage(String)
}

///|
pub(all) struct Page[T] {
  items : Array[T]
  page : Int32
  per_page : Int32
  total : Int32
  total_pages : Int32
}

///|
pub fn[T] paginate(
  items : Array[T],
  page~ : Int32,
  per_page~ : Int32,
) -> Page[T] raise PaginationError {
  if page < 1 {
    raise InvalidPage("page \{page} is not a positive integer")
  }
  if per_page < 1 {
    raise InvalidPage("perPage \{per_page} is not a positive integer")
  }
  let total = items.length()
  let total_pages = if total == 0 {
    0
  } else {
    (total + per_page - 1) / per_page
  }
  let start = (page - 1) * per_page
  let slice = if start >= total {
    []
  } else {
    let end = if start + per_page > total { total } else { start + per_page }
    items[start:end].to_owned()
  }
  { items: slice, page, per_page, total, total_pages, }
}

///|
pub fn page_to_json(page : Page[@json.Json]) -> @json.Json {
  @validation.json_object([
    ("items", @json.Json::array(page.items.copy())),
    ("page", @json.Json::number(page.page.to_double())),
    ("perPage", @json.Json::number(page.per_page.to_double())),
    ("total", @json.Json::number(page.total.to_double())),
    ("totalPages", @json.Json::number(page.total_pages.to_double())),
  ])
}

///|
/// Page numbers beyond the first, for static generation (B-33).
pub fn extra_page_numbers(total_pages : Int32) -> Array[Int32] {
  let pages : Array[Int32] = []
  for page in 2..<=total_pages {
    pages.push(page)
  }
  pages
}

///|
pub struct PaginationDecl {
  default_per_page : Int32
  max_per_page : Int32
}

///|
pub fn pagination_decl(
  default_per_page~ : Int32 = 20,
  max_per_page~ : Int32 = 100,
) -> Result[PaginationDecl, @validation.DeclarationError] {
  if default_per_page < 1 || max_per_page < default_per_page {
    return Err(
      decl_error(
        "invalid_pagination",
        "pagination",
        "defaultPerPage \{default_per_page} and maxPerPage \{max_per_page} do not form a positive range",
        "declare 1 <= defaultPerPage <= maxPerPage",
      ),
    )
  }
  Ok({ default_per_page, max_per_page, })
}

///|
/// The query schema of the pagination declaration: page and perPage
/// as coerce integers, perPage capped by the declaration (B-33).
pub fn PaginationDecl::query_schema(
  self : PaginationDecl,
) -> @validation.Schema {
  let page = @validation.coerce_number_schema(min=1.0, int=true)
  let per_page = @validation.coerce_number_schema(
    min=1.0,
    max=self.max_per_page.to_double(),
    int=true,
  )
  match (page, per_page) {
    (Ok(page), Ok(per_page)) =>
      match
        @validation.object_schema([
          ("page", @validation.optional_schema(page)),
          ("perPage", @validation.optional_schema(per_page)),
        ]) {
        Ok(schema) => schema
        Err(_) => @validation.null_schema()
      }
    _ => @validation.null_schema()
  }
}

///|
/// The output schema of the pagination declaration for one item
/// schema (B-33).
pub fn PaginationDecl::output_schema(
  _self : PaginationDecl,
  item : @validation.Schema,
) -> Result[@validation.Schema, @validation.DeclarationError] {
  let items = match @validation.array_schema(item) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  let count = match @validation.number_schema(min=0.0, int=true) {
    Ok(schema) => schema
    Err(error) => return Err(error)
  }
  @validation.object_schema([
    ("items", items),
    ("page", count),
    ("perPage", count),
    ("total", count),
    ("totalPages", count),
  ])
}

///|
/// Applies the declaration to a validated query value and an ordered
/// item list. Missing page means page 1; missing perPage means the
/// declared default.
pub fn PaginationDecl::apply(
  self : PaginationDecl,
  items : Array[@json.Json],
  query : @json.Json,
) -> @json.Json raise PaginationError {
  let page = json_number(@validation.json_field(query, "page"))
    .map(fn(n) { n.to_int() })
    .unwrap_or(1)
  let per_page = json_number(@validation.json_field(query, "perPage"))
    .map(fn(n) { n.to_int() })
    .unwrap_or(self.default_per_page)
  page_to_json(paginate(items, page~, per_page~))
}
