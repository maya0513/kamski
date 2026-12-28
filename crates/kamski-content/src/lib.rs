//! Content collections for kamski (spec §6): markdown and data
//! collections with typed references, locale versions, deterministic
//! search, markdown rendering, and RSS/Atom feed rendering.
//!
//! The core is an in-memory value. The embedding layer (file scanning,
//! YAML parsing, bundle generation) lives outside this crate and hands
//! over entry inputs; [`Collections::build`] validates declarations and
//! entries once, and reads afterwards cannot fail on shape. A manifest
//! JSON form ([`Collections::to_manifest_json`] /
//! [`Collections::from_manifest_json`]) is the hand-off between the
//! build that scans files and the runtime that serves entries.
//!
//! ```
//! use kamski_content::{
//!     CollectionDecl, CollectionKind, Collections, EntryInput, Runtime, Trust,
//! };
//! use kamski_validation::{object, string};
//! use serde_json::json;
//!
//! let guides = CollectionDecl::new(
//!     "guides",
//!     CollectionKind::Content,
//!     Runtime::Build,
//!     object(vec![("title", string())]),
//! )
//! .trust(Trust::Author)
//! .search_fields(vec!["title", "body"]);
//! let collections = Collections::build(
//!     vec![guides],
//!     vec![EntryInput::content(
//!         "guides",
//!         "hello",
//!         json!({"title": "Hello"}),
//!         "# Hello\n\nWelcome.",
//!     )],
//! )
//! .unwrap();
//! let hits = collections.search("guides", "welcome", None).unwrap();
//! assert_eq!(hits[0].entry.id(), "hello");
//! ```

mod collections;
mod declare;
mod entry;
mod error;
mod feed;
mod frontmatter;
mod manifest;
mod markdown;
mod search;

pub use collections::Collections;
pub use declare::{CollectionDecl, CollectionKind, ReferenceDecl, Runtime, Trust};
pub use entry::{Entry, EntryInput};
pub use error::{ContentError, Result};
pub use feed::{Feed, FeedItem, render_atom, render_rss, validate_feed_path};
pub use frontmatter::{Split, normalize_frontmatter, parse_yaml_scalar, split_frontmatter};
pub use manifest::{BUNDLE_WARN_BYTES, SERVER_EMBED_WARN_BYTES};
#[cfg(feature = "pulldown")]
pub use markdown::PulldownRenderer;
pub use markdown::{Heading, HtmlPolicy, Link, MarkdownRenderer, Rendered, heading_slug};
pub use search::SearchHit;
