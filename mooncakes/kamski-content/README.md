# kamski-content

Content collections for kamski (SPEC CT-01..CT-08): collection
declarations, entry construction checks, typed reference existence,
locale selection, substring search, the frontmatter conversion
contract, a self-contained GFM-subset markdown renderer, the
manifest hand-off form, and RSS/Atom feeds.

The declaration is the whole truth about a collection, including
whether it is build-runtime or server-runtime; reading a build
collection at request time is an error naming the declaration.
References are derived from the schema declaration and proved to
exist at construction, in the referencing entry's locale pool.

Markdown is author-trusted only. The default renderer drops raw
HTML unless the collection declares otherwise, and neutralizes
javascript:, vbscript:, and data: destinations either way; that
removal is limited and is not a sanitizer guarantee. The core does
not parse YAML: it owns the frontmatter split and the conversion
contract (YAML 1.2 core scalars, string keys, no duplicates, no
non-finite floats), and the embedding layer supplies the parser.

Feed links must be absolute http(s) URLs; an origin is never
guessed. Search ranking follows the shared skeleton (matched
terms, phrase, score, id, locale); score coefficients are this
implementation's.
