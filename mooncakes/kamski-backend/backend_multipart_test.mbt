/// Conformance vector BV-07: multipart collection.

///|
async test "BV-07 multipart collection and file parts" {
  let declared = must(
    endpoint(
      method=@core.Method::Post,
      path="/upload",
      input=multipart_input(
        s_obj([
          ("tags", must(@validation.array_schema(s_str()))),
          ("title", s_str()),
          (
            "count",
            @validation.optional_schema(
              must(@validation.coerce_number_schema(int=true)),
            ),
          ),
          ("attachment", must(@validation.file_schema(max_size=100L))),
        ]),
      ),
      output=JsonOutput(
        s_obj([
          ("tags", must(@validation.array_schema(s_str()))),
          ("title", s_str()),
          ("fileName", s_str()),
          ("fileSize", must(@validation.number_schema())),
        ]),
      ),
      auth=Public,
      handler=ctx => {
        let attachment = @validation.json_field(ctx.body, "attachment").unwrap_or(
          @json.Json::null(),
        )
        json_response(
          obj([
            ("tags", @validation.json_field(ctx.body, "tags").unwrap()),
            ("title", @validation.json_field(ctx.body, "title").unwrap()),
            ("fileName", @validation.json_field(attachment, "name").unwrap()),
            ("fileSize", @validation.json_field(attachment, "size").unwrap()),
          ]),
        )
      },
    ),
  )
  let router = must(Router::new([declared]))
  let boundary = "----kamski-test"
  let body = "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"tags\"\r\n\r\none\r\n" +
    "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"tags\"\r\n\r\ntwo\r\n" +
    "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"title\"\r\n\r\nfirst\r\n" +
    "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"title\"\r\n\r\nsecond\r\n" +
    "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"count\"\r\n\r\n\r\n" +
    "--" +
    boundary +
    "\r\n" +
    "Content-Disposition: form-data; name=\"attachment\"; filename=\"a.txt\"\r\n" +
    "Content-Type: text/plain\r\n\r\nhello\r\n" +
    "--" +
    boundary +
    "--\r\n"
  let response = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/upload",
      headers=[("content-type", "multipart/form-data; boundary=" + boundary)],
      body=@utf8.encode(body),
    ),
  )
  assert_eq(response.status, 200)
  let parsed = @json.parse(response.body_text())
  assert_eq(@validation.json_field(parsed, "title"), Some(str("first")))
  assert_eq(@validation.json_field(parsed, "fileName"), Some(str("a.txt")))
  assert_eq(@validation.json_field(parsed, "fileSize"), Some(num(5.0)))
  let malformed = dispatch_at(
    router,
    make_request(
      @core.Method::Post,
      "/upload",
      headers=[("content-type", "multipart/form-data; boundary=" + boundary)],
      body=@utf8.encode("not multipart"),
    ),
  )
  assert_eq(malformed.status, 400)
  assert_eq(error_code(malformed), "invalid_form_data")
}
