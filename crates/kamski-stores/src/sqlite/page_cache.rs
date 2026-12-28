use super::{SqliteStores, db_err, immediate_tx, ms, unms};
use crate::contract::{Scope, check_key};
use crate::error::{StoreError, StoreResult};
use crate::page_cache::{PageCacheEntry, PageCacheStore, TagSnapshot, check_tags};
use rusqlite::{OptionalExtension, Transaction};

fn epoch(tx: &Transaction<'_>) -> StoreResult<u64> {
    let epoch: i64 = tx
        .query_row(
            "SELECT epoch FROM kamski_page_cache_meta WHERE id = 1",
            [],
            |row| row.get(0),
        )
        .map_err(|e| db_err("reading page cache epoch", e))?;
    Ok(unms(epoch))
}

/// Generation of `tag`, tracking it if new. Past the tracked-tag
/// cap the epoch resets: all entries are dropped and generations
/// restart (S-09).
fn generation(tx: &Transaction<'_>, tag: &str, max_tracked_tags: usize) -> StoreResult<u64> {
    let existing = tx
        .query_row(
            "SELECT generation FROM kamski_page_cache_tags WHERE tag = ?1",
            [tag],
            |row| row.get::<_, i64>(0),
        )
        .optional()
        .map_err(|e| db_err("reading page cache tag generation", e))?;
    if let Some(generation) = existing {
        return Ok(unms(generation));
    }
    let tracked: i64 = tx
        .query_row("SELECT COUNT(*) FROM kamski_page_cache_tags", [], |row| {
            row.get(0)
        })
        .map_err(|e| db_err("counting tracked page cache tags", e))?;
    if tracked as usize >= max_tracked_tags {
        tx.execute("DELETE FROM kamski_page_cache", [])
            .map_err(|e| db_err("resetting page cache epoch", e))?;
        tx.execute("DELETE FROM kamski_page_cache_tags", [])
            .map_err(|e| db_err("resetting page cache epoch", e))?;
        tx.execute(
            "UPDATE kamski_page_cache_meta SET epoch = epoch + 1 WHERE id = 1",
            [],
        )
        .map_err(|e| db_err("resetting page cache epoch", e))?;
    }
    tx.execute(
        "INSERT INTO kamski_page_cache_tags (tag, generation) VALUES (?1, 0)",
        [tag],
    )
    .map_err(|e| db_err("tracking page cache tag", e))?;
    Ok(0)
}

impl PageCacheStore for SqliteStores {
    fn get(&self, key: &str) -> StoreResult<Option<PageCacheEntry>> {
        check_key("page cache store", "key", key)?;
        let now = self.now_ms();
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "reading page cache")?;
        let row = tx
            .query_row(
                "SELECT body, headers, tags, epoch, stored_at_ms, expires_at_ms
                 FROM kamski_page_cache WHERE key = ?1",
                [key],
                |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, i64>(5)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| db_err("reading page cache", e))?;
        let Some((body, headers, tags, entry_epoch, stored_at, expires_at)) = row else {
            tx.commit().map_err(|e| db_err("reading page cache", e))?;
            return Ok(None);
        };
        // An unreadable entry is a miss and is removed (S-09).
        let decoded = (|| {
            let headers: Vec<(String, String)> = serde_json::from_str(&headers).ok()?;
            let generations: Vec<(String, u64)> = serde_json::from_str(&tags).ok()?;
            Some((headers, generations))
        })();
        let fresh = match &decoded {
            Some((_, generations)) => {
                unms(entry_epoch) == epoch(&tx)?
                    && unms(expires_at) > now
                    && generations.iter().all(|(tag, generation)| {
                        tx.query_row(
                            "SELECT generation FROM kamski_page_cache_tags
                             WHERE tag = ?1",
                            [tag],
                            |row| row.get::<_, i64>(0),
                        )
                        .optional()
                        .map(|current| current.map(unms) == Some(*generation))
                        .unwrap_or(false)
                    })
            }
            None => false,
        };
        if !fresh {
            tx.execute("DELETE FROM kamski_page_cache WHERE key = ?1", [key])
                .map_err(|e| db_err("dropping stale page cache entry", e))?;
            tx.commit().map_err(|e| db_err("reading page cache", e))?;
            return Ok(None);
        }
        let (headers, generations) = decoded.expect("fresh implies decoded");
        tx.commit().map_err(|e| db_err("reading page cache", e))?;
        Ok(Some(PageCacheEntry {
            body,
            headers,
            stored_at_ms: unms(stored_at),
            expires_at_ms: unms(expires_at),
            tags: generations.into_iter().map(|(tag, _)| tag).collect(),
        }))
    }

    fn tag_snapshot(&self, tags: &[String]) -> StoreResult<TagSnapshot> {
        let tags = check_tags("page cache store", tags)?;
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "snapshotting page cache tags")?;
        let mut generations = Vec::new();
        for tag in &tags {
            generations.push((
                tag.clone(),
                generation(&tx, tag, self.options.page_cache_max_tracked_tags)?,
            ));
        }
        let snapshot = TagSnapshot {
            epoch: epoch(&tx)?,
            generations,
        };
        tx.commit()
            .map_err(|e| db_err("snapshotting page cache tags", e))?;
        Ok(snapshot)
    }

    fn put(
        &self,
        key: &str,
        body: Vec<u8>,
        headers: Vec<(String, String)>,
        ttl_ms: u64,
        snapshot: TagSnapshot,
    ) -> StoreResult<bool> {
        check_key("page cache store", "key", key)?;
        if ttl_ms == 0 {
            return Err(StoreError::invalid_argument(
                "page cache store: ttl_ms must be a positive number of \
                 milliseconds, got 0; declare how long the page may be served \
                 from cache",
            ));
        }
        let size_bytes = body.len() as u64
            + headers
                .iter()
                .map(|(n, v)| (n.len() + v.len()) as u64)
                .sum::<u64>();
        if size_bytes > self.options.page_cache_max_bytes {
            return Ok(false);
        }
        let now = self.now_ms();
        let headers_json = serde_json::to_string(&headers).expect("header pairs serialize");
        let tags_json = serde_json::to_string(&snapshot.generations).expect("tags serialize");
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "writing page cache")?;
        tx.execute(
            "INSERT INTO kamski_page_cache
                (key, body, headers, tags, epoch, stored_at_ms, expires_at_ms,
                 size_bytes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(key) DO UPDATE SET body = ?2, headers = ?3, tags = ?4,
                epoch = ?5, stored_at_ms = ?6, expires_at_ms = ?7,
                size_bytes = ?8",
            rusqlite::params![
                key,
                body,
                headers_json,
                tags_json,
                ms(snapshot.epoch),
                ms(now),
                ms(now.saturating_add(ttl_ms)),
                ms(size_bytes)
            ],
        )
        .map_err(|e| db_err("writing page cache", e))?;
        // Evict oldest until within the byte cap, keeping the entry
        // just written.
        loop {
            let total: i64 = tx
                .query_row(
                    "SELECT COALESCE(SUM(size_bytes), 0) FROM kamski_page_cache",
                    [],
                    |row| row.get(0),
                )
                .map_err(|e| db_err("measuring page cache", e))?;
            if total as u64 <= self.options.page_cache_max_bytes {
                break;
            }
            let evicted = tx
                .execute(
                    "DELETE FROM kamski_page_cache WHERE key = (
                        SELECT key FROM kamski_page_cache
                        WHERE key != ?1 ORDER BY stored_at_ms ASC, key ASC LIMIT 1
                     )",
                    [key],
                )
                .map_err(|e| db_err("evicting page cache entries", e))?;
            if evicted == 0 {
                break;
            }
        }
        tx.commit().map_err(|e| db_err("writing page cache", e))?;
        Ok(true)
    }

    fn bump_tag(&self, tag: &str) -> StoreResult<()> {
        check_key("page cache store", "tag", tag)?;
        let mut conn = self.conn();
        let tx = immediate_tx(&mut conn, "bumping page cache tag")?;
        generation(&tx, tag, self.options.page_cache_max_tracked_tags)?;
        tx.execute(
            "UPDATE kamski_page_cache_tags SET generation = generation + 1
             WHERE tag = ?1",
            [tag],
        )
        .map_err(|e| db_err("bumping page cache tag", e))?;
        tx.commit().map_err(|e| db_err("bumping page cache tag", e))
    }

    fn delete(&self, key: &str) -> StoreResult<bool> {
        check_key("page cache store", "key", key)?;
        let changed = self
            .conn()
            .execute("DELETE FROM kamski_page_cache WHERE key = ?1", [key])
            .map_err(|e| db_err("deleting page cache entry", e))?;
        Ok(changed > 0)
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
