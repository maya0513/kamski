///|
/// Conformance vectors TV-01..TV-09 from .local/spec/VECTORS.md.
fn[T] must(result : Result[T, @validation.DeclarationError]) -> T {
  match result {
    Ok(value) => value
    Err(error) => abort(error.message())
  }
}

///|
fn str(value : String) -> @json.Json {
  @json.Json::string(value)
}

///|
fn obj(pairs : Array[(String, @json.Json)]) -> @json.Json {
  @validation.json_object(pairs)
}

///|
fn post_schema() -> @validation.Schema {
  must(
    @validation.object_schema([
      ("title", must(@validation.string_schema())),
      (
        "tags",
        must(@validation.array_schema(must(@validation.string_schema()))),
      ),
      ("author", must(@validation.reference_schema("authors"))),
      (
        "related",
        must(
          @validation.array_schema(must(@validation.reference_schema("posts"))),
        ),
      ),
      ("draft", @validation.optional_schema(@validation.boolean_schema())),
    ]),
  )
}

///|
fn authors_collection() -> CollectionDecl {
  must(
    collection(
      name="authors",
      kind=DataCollection,
      runtime=ServerRuntime,
      dir="content/authors",
      schema=must(
        @validation.object_schema([("name", must(@validation.string_schema()))]),
      ),
    ),
  )
}

///|
fn posts_collection(runtime : CollectionRuntime) -> CollectionDecl {
  must(
    collection(
      name="posts",
      kind=ContentCollection,
      runtime~,
      dir="content/posts",
      schema=post_schema(),
      search_fields=["title", "tags", "body"],
      draft_field=Some("draft"),
      locales=["en", "ja"],
    ),
  )
}

///|
fn sample_store() -> ContentStore {
  must(
    content_store(
      collections=[authors_collection(), posts_collection(ServerRuntime)],
      default_locale=Some("en"),
      entries=[
        entry_input(
          collection="authors",
          id="ren",
          data=obj([("name", str("Ren"))]),
        ),
        entry_input(
          collection="posts",
          id="hello",
          locale=Some("en"),
          data=obj([
            ("title", str("Hello world")),
            ("tags", @json.Json::array([str("intro")])),
            ("author", str("ren")),
            ("related", @json.Json::array([str("hello")])),
          ]),
          body=Some("# Hello\n\nWorld **bold** text."),
        ),
        entry_input(
          collection="posts",
          id="hello",
          locale=Some("ja"),
          data=obj([
            ("title", str("こんにちは世界")),
            ("tags", @json.Json::array([str("入門")])),
            ("author", str("ren")),
            ("related", @json.Json::array([])),
          ]),
          body=Some("# こんにちは\n\n世界。"),
        ),
        entry_input(
          collection="posts",
          id="draft-note",
          data=obj([
            ("title", str("Hello draft")),
            ("tags", @json.Json::array([])),
            ("author", str("ren")),
            ("related", @json.Json::array([])),
            ("draft", @json.Json::boolean(true)),
          ]),
          body=Some("Unfinished hello."),
        ),
      ],
    ),
  )
}

///|
test "TV-01 duplicate identity, unknown collection, kind mismatch fail" {
  let authors = authors_collection()
  let duplicate = content_store(collections=[authors], entries=[
    entry_input(
      collection="authors",
      id="ren",
      data=obj([("name", str("Ren"))]),
    ),
    entry_input(
      collection="authors",
      id="ren",
      data=obj([("name", str("Ren 2"))]),
    ),
  ])
  assert_true(duplicate is Err(_))
  let unknown = content_store(collections=[authors], entries=[
    entry_input(collection="ghosts", id="ren", data=obj([])),
  ])
  assert_true(unknown is Err(_))
  // A body on a data collection is a kind mismatch.
  let body_on_data = content_store(collections=[authors], entries=[
    entry_input(
      collection="authors",
      id="ren",
      data=obj([("name", str("Ren"))]),
      body=Some("text"),
    ),
  ])
  assert_true(body_on_data is Err(_))
  // A content entry without a body likewise.
  let no_body = content_store(
    collections=[authors_collection(), posts_collection(ServerRuntime)],
    entries=[
      entry_input(
        collection="authors",
        id="ren",
        data=obj([("name", str("Ren"))]),
      ),
      entry_input(
        collection="posts",
        id="x",
        data=obj([
          ("title", str("X")),
          ("tags", @json.Json::array([])),
          ("author", str("ren")),
          ("related", @json.Json::array([])),
        ]),
      ),
    ],
  )
  assert_true(no_body is Err(_))
}

///|
test "TV-02 references must exist; lists and self references resolve" {
  let missing = content_store(
    collections=[authors_collection(), posts_collection(ServerRuntime)],
    entries=[
      entry_input(
        collection="posts",
        id="x",
        data=obj([
          ("title", str("X")),
          ("tags", @json.Json::array([])),
          ("author", str("ghost")),
          ("related", @json.Json::array([])),
        ]),
        body=Some("body"),
      ),
    ],
  )
  match missing {
    Ok(_) => abort("missing reference must fail construction")
    Err(error) => assert_true(error.cause.contains("authors/ghost"))
  }
  let store = sample_store()
  let hello = must(store.get("posts", "hello", locale=Some("en"))).unwrap()
  let related = must(store.resolve_reference(hello, "related"))
  assert_eq(related.length(), 1)
  assert_eq(related[0].id(), "hello")
  let author = must(store.resolve_reference(hello, "author"))
  assert_eq(author[0].id(), "ren")
  assert_true(store.resolve_reference(hello, "title") is Err(_))
}

///|
test "TV-03 build collection read at request time names the declaration" {
  let store = must(
    content_store(
      collections=[authors_collection(), posts_collection(BuildRuntime)],
      entries=[
        entry_input(
          collection="authors",
          id="ren",
          data=obj([("name", str("Ren"))]),
        ),
      ],
    ),
  )
  match store.entries_for_request("posts") {
    Ok(_) => abort("build collection must refuse request reads")
    Err(error) => assert_true(error.cause.contains("posts"))
  }
  assert_true(store.entries("posts") is Ok(_))
  assert_true(store.entries_for_request("authors") is Ok(_))
}

///|
test "TV-04 locale selection: locale-less, requested, then default" {
  let store = sample_store()
  // draft-note is locale-less and wins for any requested locale.
  let draft = must(store.get("posts", "draft-note", locale=Some("ja")))
  assert_eq(draft.unwrap().locale(), None)
  let ja = must(store.get("posts", "hello", locale=Some("ja")))
  assert_eq(ja.unwrap().locale(), Some("ja"))
  // No fr version: falls back to the default locale, not to ja.
  let fr = must(store.get("posts", "hello", locale=Some("fr")))
  assert_eq(fr.unwrap().locale(), Some("en"))
  // No locale requested: the default version.
  let plain = must(store.get("posts", "hello"))
  assert_eq(plain.unwrap().locale(), Some("en"))
  assert_true(must(store.get("posts", "missing")) is None)
}

///|
test "TV-05 search ranking, phrase, Japanese substring, empty, undeclared" {
  let store = sample_store()
  let hits = must(store.search("posts", "hello world", locale=Some("en")))
  assert_true(hits.length() >= 2)
  assert_eq(hits[0].entry.id(), "hello")
  assert_true(hits[0].phrase_match)
  // Drafts stay, flagged.
  let draft_hits = must(store.search("posts", "hello", locale=Some("en")))
  assert_true(
    draft_hits.any(fn(hit) {
      hit.entry.id() == "draft-note" && hit.entry.is_draft()
    }),
  )
  // Japanese substring without spaces is one term.
  let ja_hits = must(
    store.search("posts", "こんにちは", locale=Some("ja")),
  )
  assert_eq(ja_hits.length(), 1)
  assert_eq(ja_hits[0].entry.id(), "hello")
  assert_eq(must(store.search("posts", "   ")).length(), 0)
  assert_true(store.search("authors", "ren") is Err(_))
}
