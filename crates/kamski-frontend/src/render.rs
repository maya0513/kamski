//! The render pipeline shared by dispatch and static generation:
//! load, props validation, head merge, content, layouts, document
//! or fragment assembly.

use crate::ctx::{LoadCtx, PageError, RenderCtx, RenderMode};
use crate::document::{assemble_document, island_assets, script_tag};
use crate::frontend::Frontend;
use crate::head::Head;
use crate::html::{Element, Html};
use crate::page::Page;
use crate::serializer::encode_value;
use kamski_core::{Params, Request, Value, parse_query};
use std::cell::RefCell;
use std::panic::{AssertUnwindSafe, catch_unwind};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum RenderKind {
    Document,
    Fragment,
}

pub(crate) fn guarded<T>(
    what: &str,
    f: impl FnOnce() -> Result<T, PageError>,
) -> Result<T, PageError> {
    match catch_unwind(AssertUnwindSafe(f)) {
        Ok(result) => result,
        Err(payload) => {
            let message = payload
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown panic".to_string());
            Err(PageError::Error(format!("{what} panicked: {message}")))
        }
    }
}

impl Frontend {
    pub(crate) fn load_props(
        &self,
        page: &Page,
        request: &Request,
        params: &Params,
    ) -> Result<Value, PageError> {
        let Some(load) = &page.load else {
            return Ok(Value::Object(Default::default()));
        };
        let query = parse_query(&request.query, &kamski_validation::object(vec![]));
        let ctx = LoadCtx {
            request,
            params,
            query: &query,
        };
        let props = load(&ctx)?;
        let Some(object) = props.as_object() else {
            return Err(PageError::Error(format!(
                "load for page {:?} returned a non-object props value; \
                 load must return a plain object",
                page.path()
            )));
        };
        for reserved in ["params", "request", "kamskiLoadResult"] {
            if object.contains_key(reserved) {
                return Err(PageError::Error(format!(
                    "load for page {:?} returned props with reserved key \
                     {reserved:?}; rename the prop",
                    page.path()
                )));
            }
        }
        Ok(props)
    }

    pub(crate) fn merged_head(&self, page: &Page, props: &Value) -> Result<Head, PageError> {
        let mut head = self.config.default_head.clone();
        for id in &page.layout_ids {
            if let Some(layout) = self.layout(id)
                && let Some(layout_head) = layout.head_value()
            {
                head.merge(layout_head.clone());
            }
        }
        if let Some(page_head) = &page.head {
            head.merge(page_head.clone());
        }
        if let Some(head_fn) = &page.head_fn {
            head.merge(head_fn(props)?);
        }
        Ok(head)
    }

    pub(crate) fn render_document(
        &self,
        page: &Page,
        request: &Request,
        params: &Params,
    ) -> Result<String, PageError> {
        self.render_page(page, request, params, RenderKind::Document, None)
    }

    pub(crate) fn render_page(
        &self,
        page: &Page,
        request: &Request,
        params: &Params,
        kind: RenderKind,
        nonce: Option<&str>,
    ) -> Result<String, PageError> {
        guarded("page render", || {
            self.render_page_inner(page, request, params, kind, nonce)
        })
    }

    fn render_page_inner(
        &self,
        page: &Page,
        request: &Request,
        params: &Params,
        kind: RenderKind,
        nonce: Option<&str>,
    ) -> Result<String, PageError> {
        let props = self.load_props(page, request, params)?;
        let head = self.merged_head(page, &props)?;
        let used_islands = RefCell::new(Vec::new());
        let ctx = RenderCtx::new(&props, params, request, &self.islands, &used_islands);
        let content = (page.render)(&ctx)?;
        let head_inner = head
            .render(self.config.site_origin.as_deref(), nonce)
            .map_err(|e| PageError::Error(e.0))?;
        match kind {
            RenderKind::Fragment => {
                let (styles, island_scripts) =
                    island_assets(&self.islands, &used_islands.borrow(), nonce);
                let template = Element::new("template")
                    .attr("data-kamski-swap-head", "")
                    .child(Html::concat([head_inner, styles]))
                    .build()
                    .map_err(|e| PageError::Error(e.0))?;
                Ok(Html::concat([template, content, island_scripts]).into_string())
            }
            RenderKind::Document => {
                let mut body = content;
                for id in page.layout_ids.iter().rev() {
                    let layout = self.layout(id).expect("layout references validated");
                    body = layout.render(&ctx, body)?;
                }
                // Layouts may place islands too, so assets are
                // collected after layout rendering.
                let (styles, island_scripts) =
                    island_assets(&self.islands, &used_islands.borrow(), nonce);
                let mut scripts: Vec<Html> = Vec::new();
                if page.render_mode == RenderMode::Client {
                    let json = encode_value(&props).map_err(|e| PageError::Error(e.0))?;
                    scripts.push(
                        Element::new("script")
                            .attr("type", "application/json")
                            .attr("id", "kamski-props")
                            .attr("data-kamski-page", page.path())
                            .child(Html::raw_trusted(json))
                            .build()
                            .map_err(|e| PageError::Error(e.0))?,
                    );
                }
                scripts.push(island_scripts);
                if let Some(src) = &self.config.navigation_script {
                    scripts.push(script_tag(src, nonce));
                }
                if let Some(src) = &page.client_script {
                    scripts.push(script_tag(src, nonce));
                }
                let document = assemble_document(
                    &self.config.lang,
                    Html::concat([head_inner, styles]),
                    body,
                    Html::concat(scripts),
                );
                Ok(document.into_string())
            }
        }
    }
}
