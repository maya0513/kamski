///|
/// RSS 2.0 rendering. Escaping is owned here; item dates convert
/// from RFC 3339 to RFC 822 GMT.
pub fn render_rss(
  feed : FeedDecl,
  items : Array[FeedItem],
) -> Result[String, @validation.DeclarationError] {
  match check_items(items) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let out : Array[String] = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<rss version=\"2.0\"><channel>",
    "<title>" + escape_text(feed.title) + "</title>",
    "<link>" + escape_text(feed.link) + "</link>",
  ]
  match feed.description {
    Some(description) =>
      out.push("<description>" + escape_text(description) + "</description>")
    None => ()
  }
  match feed.language {
    Some(language) =>
      out.push("<language>" + escape_text(language) + "</language>")
    None => ()
  }
  match feed.updated {
    Some(updated) =>
      out.push(
        "<lastBuildDate>" +
        rfc822_gmt(parse_rfc3339_ms(updated).unwrap()) +
        "</lastBuildDate>",
      )
    None => ()
  }
  for item in items {
    out.push("<item>")
    out.push("<title>" + escape_text(item.title) + "</title>")
    out.push("<link>" + escape_text(item.link) + "</link>")
    out.push(
      "<guid isPermaLink=\"false\">" +
      escape_text(item.id.unwrap_or(item.link)) +
      "</guid>",
    )
    match item.summary {
      Some(summary) =>
        out.push("<description>" + escape_text(summary) + "</description>")
      None => ()
    }
    match item.author {
      Some(author) =>
        out.push("<author>" + escape_text(author) + "</author>")
      None => ()
    }
    match item.published {
      Some(published) =>
        out.push(
          "<pubDate>" +
          rfc822_gmt(parse_rfc3339_ms(published).unwrap()) +
          "</pubDate>",
        )
      None => ()
    }
    out.push("</item>")
  }
  out.push("</channel></rss>")
  Ok(out.join("\n"))
}

///|
/// Atom rendering. Dates stay RFC 3339, normalized to UTC. The feed
/// updated stamp falls back to the newest item date; a feed with no
/// date anywhere is refused rather than stamped with a guessed time.
pub fn render_atom(
  feed : FeedDecl,
  items : Array[FeedItem],
) -> Result[String, @validation.DeclarationError] {
  match check_items(items) {
    Err(error) => return Err(error)
    Ok(_) => ()
  }
  let mut updated_ms : Int64? = feed.updated.bind(parse_rfc3339_ms)
  for item in items {
    for date in [item.updated, item.published] {
      match date.bind(parse_rfc3339_ms) {
        Some(ms) =>
          match updated_ms {
            Some(current) if current >= ms => ()
            _ => updated_ms = Some(ms)
          }
        None => ()
      }
    }
  }
  let updated_ms = match updated_ms {
    Some(ms) => ms
    None =>
      return Err(
        feed_error(
          "the Atom feed has no updated date on the feed or any item",
        ),
      )
  }
  let out : Array[String] = [
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<feed xmlns=\"http://www.w3.org/2005/Atom\">",
    "<title>" + escape_text(feed.title) + "</title>",
    "<link href=\"" + escape_attr(feed.link) + "\"/>",
    "<id>" + escape_text(feed.link) + "</id>",
    "<updated>" + rfc3339_utc(updated_ms) + "</updated>",
  ]
  match feed.description {
    Some(description) =>
      out.push("<subtitle>" + escape_text(description) + "</subtitle>")
    None => ()
  }
  for item in items {
    out.push("<entry>")
    out.push("<title>" + escape_text(item.title) + "</title>")
    out.push("<link href=\"" + escape_attr(item.link) + "\"/>")
    out.push("<id>" + escape_text(item.id.unwrap_or(item.link)) + "</id>")
    match item.published {
      Some(published) =>
        out.push(
          "<published>" +
          rfc3339_utc(parse_rfc3339_ms(published).unwrap()) +
          "</published>",
        )
      None => ()
    }
    let item_updated = match item.updated.bind(parse_rfc3339_ms) {
      Some(ms) => Some(ms)
      None => item.published.bind(parse_rfc3339_ms)
    }
    match item_updated {
      Some(ms) => out.push("<updated>" + rfc3339_utc(ms) + "</updated>")
      None =>
        return Err(
          feed_error(
            "Atom entry \{item.title} has no published or updated date",
          ),
        )
    }
    match item.author {
      Some(author) =>
        out.push(
          "<author><name>" + escape_text(author) + "</name></author>",
        )
      None => ()
    }
    match item.summary {
      Some(summary) =>
        out.push("<summary>" + escape_text(summary) + "</summary>")
      None => ()
    }
    match item.content {
      Some(content) =>
        out.push(
          "<content type=\"html\">" + escape_text(content) + "</content>",
        )
      None => ()
    }
    out.push("</entry>")
  }
  out.push("</feed>")
  Ok(out.join("\n"))
}
