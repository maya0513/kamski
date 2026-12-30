///|
/// The render pipeline shared by dispatch and static generation
/// (F-18): load, props validation, head merge, content, layouts,
/// document or fragment assembly. Load and render are separate
/// phases so the page cache can snapshot tag generations between
/// them, after dynamic tags are known and before rendering starts.
pub(all) struct FrontendContext {
  now_ms : Int64
}

///|
pub fn frontend_context(now_ms~ : Int64) -> FrontendContext {
  { now_ms, }
}

///|
priv enum LoadOutcome {
  LoadedProps(@json.Json, Array[String])
  LoadNotFound
  LoadRedirect(String, Int32)
  LoadFailed(String)
}

///|
fn run_load(
  page : PageDecl,
  params : Array[(String, @core.ParamValue)],
  request : @core.Request,
) -> LoadOutcome {
  let context : PageLoadContext = {
    params,
    query: request.query,
    headers: request.headers,
    path: request.path,
  }
  let result = (page.load)(context) catch {
    error => return LoadFailed("\{error}")
  }
  match result {
    PropsResult(props, dynamic_tags) =>
      match page.props_schema {
        Some(schema) =>
          match schema.validate(props) {
            Ok(validated) => LoadedProps(validated, dynamic_tags)
            Err(issues) => {
              let codes = issues.map(fn(issue) { issue.code }).join(", ")
              LoadFailed("props fail the declared schema: \{codes}")
            }
          }
        None => LoadedProps(props, dynamic_tags)
      }
    NotFoundResult => LoadNotFound
    RedirectResult(location, status) => LoadRedirect(location, status)
  }
}

///|
priv struct RenderedContent {
  head : MergedHead
  content : Html
  wrapped : Html
}

///|
fn run_render(
  front : Frontend,
  page : PageDecl,
  params : Array[(String, @core.ParamValue)],
  props : @json.Json,
  path : String,
) -> Result[RenderedContent, String] {
  let context : PageContext = { params, props, islands: front.islands, path, }
  let render_result = (page.render)(context) catch {
    error => return Err("\{error}")
  }
  let content = match render_result {
    Ok(html) => html
    Err(reason) => return Err(reason)
  }
  let declarations : Array[HeadDecl] = [front.site_head]
  for layout_id in page.layouts {
    declarations.push(front.layout(layout_id).head)
  }
  declarations.push(page.head)
  let head = match merge_heads(declarations, site=front.site) {
    Ok(head) => head
    Err(error) => return Err(error.message())
  }
  let mut wrapped = content
  let mut index = page.layouts.length() - 1
  while index >= 0 {
    wrapped = (front.layout(page.layouts[index]).wrap)(wrapped)
    index -= 1
  }
  Ok({ head, content, wrapped, })
}

///|
/// Assembles a full document. Island assets and, for client pages,
/// the props script and client script close the body.
fn assemble_document(
  front : Frontend,
  page : PageDecl?,
  head : MergedHead,
  wrapped : Html,
  props : @json.Json?,
  nonce : String?,
) -> Result[String, @validation.DeclarationError] {
  let assets = match island_asset_tags(front.islands, wrapped, nonce) {
    Ok(tags) => tags
    Err(error) => return Err(error)
  }
  let nonce_attr = match nonce {
    Some(value) => " nonce=\"" + escape_attr(value) + "\""
    None => ""
  }
  let mut client = ""
  match page {
    Some(page) if page.render_mode == ClientRender => {
      let encoded = match
        encode_value(value_from_json(props.unwrap_or(@json.Json::null()))) {
        Ok(text) => text
        Err(error) => return Err(error)
      }
      client = "<script type=\"application/json\" data-kamski-props" +
        nonce_attr +
        ">" +
        encoded +
        "</script><script src=\"" +
        escape_attr(page.client_script.unwrap()) +
        "\"" +
        nonce_attr +
        " defer></script>"
    }
    _ => ()
  }
  Ok(
    "<!DOCTYPE html><html lang=\"" +
    escape_attr(front.lang) +
    "\"><head><meta charset=\"utf-8\">" +
    render_head(head) +
    "</head><body>" +
    render_html_with_nonce(wrapped, nonce) +
    assets +
    client +
    "</body></html>",
  )
}

///|
fn html_response(
  front : Frontend,
  status : Int32,
  body : String,
  layout_ids : Array[String],
  nonce : String?,
  extra_headers : Array[(String, String)],
) -> @core.Response {
  let headers : Array[(String, String)] = [
    ("content-type", "text/html; charset=utf-8"),
    ("content-security-policy", front.csp.policy(nonce~)),
    ("x-kamski-layout", layout_ids.join(",")),
  ]
  for header in extra_headers {
    headers.push(header)
  }
  match
    @core.Response::new(
      status~,
      headers=@core.Headers::new(headers),
      body=@utf8.encode(body),
    ) {
    Ok(response) => response
    Err(error) => abort(error.message())
  }
}

///|
fn plain_error_response(status : Int32) -> @core.Response {
  if status == 404 {
    @core.Response::error_json(404, "not_found")
  } else {
    match
      @core.Response::new(
        status=500,
        headers=@core.Headers::new([
          ("content-type", "text/plain; charset=utf-8"),
        ]),
        body=@utf8.encode("Internal Server Error"),
      ) {
      Ok(response) => response
      Err(error) => abort(error.message())
    }
  }
}

///|
/// The error response: the declared error page in document mode,
/// otherwise the plain fallback (JSON 404, plain 500). A failing
/// error page falls back plainly rather than recursing.
fn error_response(
  front : Frontend,
  status : Int32,
  path : String,
  nonce : String?,
  extra_headers : Array[(String, String)],
) -> @core.Response {
  match front.error_page(status) {
    None => {
      let response = plain_error_response(status)
      append_headers(response, extra_headers)
    }
    Some(error_page) => {
      let context : PageContext = {
        params: [],
        props: @validation.json_object([]),
        islands: front.islands,
        path,
      }
      let render_result = (error_page.render)(context) catch {
        _ => return append_headers(plain_error_response(status), extra_headers)
      }
      let content = match render_result {
        Ok(html) => html
        Err(_) =>
          return append_headers(plain_error_response(status), extra_headers)
      }
      let declarations : Array[HeadDecl] = [front.site_head]
      for layout_id in error_page.layouts {
        declarations.push(front.layout(layout_id).head)
      }
      declarations.push(error_page.head)
      let head = match merge_heads(declarations, site=front.site) {
        Ok(head) => head
        Err(_) =>
          return append_headers(plain_error_response(status), extra_headers)
      }
      let mut wrapped = content
      let mut index = error_page.layouts.length() - 1
      while index >= 0 {
        wrapped = (front.layout(error_page.layouts[index]).wrap)(wrapped)
        index -= 1
      }
      match assemble_document(front, None, head, wrapped, None, nonce) {
        Ok(body) =>
          html_response(
            front,
            status,
            body,
            error_page.layouts,
            nonce,
            extra_headers,
          )
        Err(_) => append_headers(plain_error_response(status), extra_headers)
      }
    }
  }
}

///|
fn append_headers(
  response : @core.Response,
  extra : Array[(String, String)],
) -> @core.Response {
  if extra.is_empty() {
    return response
  }
  let headers = response.headers.entries()
  for header in extra {
    headers.push(header)
  }
  match
    @core.Response::new(
      status=response.status,
      headers=@core.Headers::new(headers),
      body=response.body,
    ) {
    Ok(updated) => updated
    Err(_) => response
  }
}

///|
/// HEAD keeps the GET headers and content-length, drops the body.
fn head_response(response : @core.Response) -> @core.Response {
  let headers = response.headers.entries()
  if response.headers.get("content-length") is None {
    headers.push(("content-length", "\{response.body.length()}"))
  }
  match
    @core.Response::new(
      status=response.status,
      headers=@core.Headers::new(headers),
      body=b"",
    ) {
    Ok(head) => head
    Err(_) => response
  }
}
