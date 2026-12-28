//! One site-origin declaration for the whole app (spec B-34).
//!
//! Three crates each grew their own spelling of the same fact: the
//! backend `Site` value, the frontend origin string, and the i18n
//! crate's site origin. [`SiteOrigin`] is the runtime's single
//! declaration; [`crate::AppBuilder::site`] distributes it to the
//! backend router and the frontend builder so the three cannot
//! drift apart, and [`SiteOrigin::i18n_site_origin`] converts it
//! to the i18n crate's own `SiteOrigin` type, so hreflang
//! generation reads the same declaration in its own spelling.
//!
//! The origin is never derived from a request `Host` header, and a
//! path prefix is a declaration error (spec B-34): the backend
//! `Site::parse` rules are the rules here.

use kamski_backend::Site;
use kamski_core::DeclarationError;

/// The declared site origin, such as `https://example.com`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct SiteOrigin {
    site: Site,
}

impl SiteOrigin {
    /// Parse an origin-only declaration. A lone trailing slash is
    /// accepted and dropped; a path, query, userinfo, or a
    /// non-http(s) scheme is a declaration error naming the fix.
    pub fn parse(raw: &str) -> Result<SiteOrigin, DeclarationError> {
        Site::parse(raw).map(|site| SiteOrigin { site })
    }

    /// The origin string, with no trailing slash:
    /// `https://example.com`.
    pub fn origin(&self) -> &str {
        self.site.origin()
    }

    /// The backend share: the `Site` value the router holds (spec
    /// B-34) and OpenAPI generation reads.
    pub fn backend_site(&self) -> Site {
        self.site.clone()
    }

    /// The frontend share: the origin string the frontend builder
    /// takes for canonical/hreflang/sitemap resolution.
    pub fn frontend_origin(&self) -> &str {
        self.site.origin()
    }

    /// The i18n share: this origin as the i18n crate's typed
    /// `SiteOrigin` (hreflang hrefs join against it, spec I-02),
    /// converted from the one declaration instead of re-parsed
    /// from a second string the caller keeps in sync. The i18n
    /// parser is stricter about the host (ASCII/punycode only),
    /// so an origin the backend accepted with a non-ASCII host
    /// is a declaration error here naming the fix, never a
    /// silently different origin.
    pub fn i18n_site_origin(&self) -> Result<kamski_i18n::SiteOrigin, DeclarationError> {
        kamski_i18n::SiteOrigin::parse(self.site.origin()).map_err(|error| {
            DeclarationError(format!(
                "site origin {:?} cannot be the i18n site origin: {}; \
                 declare the host in its punycode (xn--...) form so one \
                 origin serves the backend, the frontend, and i18n",
                self.site.origin(),
                error.0
            ))
        })
    }

    /// Join a site-relative absolute path onto the origin. A path
    /// that is not site-relative (`/reset-password` shape) is an
    /// error; a relative URL is never produced.
    pub fn absolute_url(&self, path: &str) -> Result<String, DeclarationError> {
        self.site.absolute_url(path)
    }
}

impl From<Site> for SiteOrigin {
    fn from(site: Site) -> SiteOrigin {
        SiteOrigin { site }
    }
}

impl From<&Site> for SiteOrigin {
    fn from(site: &Site) -> SiteOrigin {
        SiteOrigin { site: site.clone() }
    }
}

impl TryFrom<&SiteOrigin> for kamski_i18n::SiteOrigin {
    type Error = DeclarationError;

    fn try_from(site: &SiteOrigin) -> Result<kamski_i18n::SiteOrigin, DeclarationError> {
        site.i18n_site_origin()
    }
}

impl TryFrom<SiteOrigin> for kamski_i18n::SiteOrigin {
    type Error = DeclarationError;

    fn try_from(site: SiteOrigin) -> Result<kamski_i18n::SiteOrigin, DeclarationError> {
        site.i18n_site_origin()
    }
}
