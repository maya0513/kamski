use super::{SqliteStores, db_err, ms, unms};
use crate::contract::Scope;
use crate::error::{StoreError, StoreResult};
use crate::object::{
    ObjectListPage, ObjectMeta, ObjectStore, StoredObject, check_content_type, check_object_key,
};
use rusqlite::OptionalExtension;

impl ObjectStore for SqliteStores {
    fn put(
        &self,
        key: &str,
        bytes: Vec<u8>,
        content_type: Option<&str>,
    ) -> StoreResult<ObjectMeta> {
        check_object_key("object store", key)?;
        check_content_type("object store", content_type)?;
        if let Some(max) = self.options.object_max_bytes
            && bytes.len() as u64 > max
        {
            return Err(StoreError::invalid_argument(format!(
                "object store: object {key:?} is {} bytes, over the declared \
                 object_max_bytes {max}; store a smaller object or raise the \
                 declaration",
                bytes.len()
            )));
        }
        let meta = ObjectMeta {
            key: key.to_string(),
            size_bytes: bytes.len() as u64,
            content_type: content_type.map(str::to_string),
            updated_at_ms: self.now_ms(),
        };
        self.conn()
            .execute(
                "INSERT INTO kamski_objects (key, body, content_type, updated_at_ms)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(key) DO UPDATE
                    SET body = ?2, content_type = ?3, updated_at_ms = ?4",
                rusqlite::params![key, bytes, content_type, ms(meta.updated_at_ms)],
            )
            .map_err(|e| db_err("writing object", e))?;
        Ok(meta)
    }

    fn get(&self, key: &str) -> StoreResult<Option<StoredObject>> {
        check_object_key("object store", key)?;
        let row = self
            .conn()
            .query_row(
                "SELECT body, content_type, updated_at_ms
                 FROM kamski_objects WHERE key = ?1",
                [key],
                |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| db_err("reading object", e))?;
        Ok(
            row.map(|(bytes, content_type, updated_at_ms)| StoredObject {
                meta: ObjectMeta {
                    key: key.to_string(),
                    size_bytes: bytes.len() as u64,
                    content_type,
                    updated_at_ms: unms(updated_at_ms),
                },
                bytes,
            }),
        )
    }

    fn head(&self, key: &str) -> StoreResult<Option<ObjectMeta>> {
        check_object_key("object store", key)?;
        let row = self
            .conn()
            .query_row(
                "SELECT LENGTH(body), content_type, updated_at_ms
                 FROM kamski_objects WHERE key = ?1",
                [key],
                |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, i64>(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| db_err("reading object metadata", e))?;
        Ok(row.map(|(size, content_type, updated_at_ms)| ObjectMeta {
            key: key.to_string(),
            size_bytes: unms(size),
            content_type,
            updated_at_ms: unms(updated_at_ms),
        }))
    }

    fn list(
        &self,
        prefix: &str,
        cursor: Option<&str>,
        limit: usize,
    ) -> StoreResult<ObjectListPage> {
        if limit == 0 {
            return Err(StoreError::invalid_argument(
                "object store: list limit must be a positive integer, got 0; \
                 request at least 1 object per page",
            ));
        }
        let conn = self.conn();
        // Key order is bytewise for ASCII keys, matching the
        // memory store's string order. The prefix range uses the
        // primary key index; cursor continues after the last key.
        let mut stmt = conn
            .prepare(
                "SELECT key, LENGTH(body), content_type, updated_at_ms
                 FROM kamski_objects
                 WHERE substr(key, 1, length(?1)) = ?1
                   AND (?2 IS NULL OR key > ?2)
                 ORDER BY key ASC LIMIT ?3",
            )
            .map_err(|e| db_err("listing objects", e))?;
        let rows = stmt
            .query_map(
                rusqlite::params![prefix, cursor, (limit + 1) as i64],
                |row| {
                    Ok(ObjectMeta {
                        key: row.get(0)?,
                        size_bytes: unms(row.get::<_, i64>(1)?),
                        content_type: row.get(2)?,
                        updated_at_ms: unms(row.get::<_, i64>(3)?),
                    })
                },
            )
            .map_err(|e| db_err("listing objects", e))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| db_err("listing objects", e))?;
        let mut objects = rows;
        let next_cursor = if objects.len() > limit {
            objects.truncate(limit);
            objects.last().map(|m| m.key.clone())
        } else {
            None
        };
        Ok(ObjectListPage {
            objects,
            next_cursor,
        })
    }

    fn delete(&self, key: &str) -> StoreResult<bool> {
        check_object_key("object store", key)?;
        let changed = self
            .conn()
            .execute("DELETE FROM kamski_objects WHERE key = ?1", [key])
            .map_err(|e| db_err("deleting object", e))?;
        Ok(changed > 0)
    }

    fn scope(&self) -> Scope {
        self.scope
    }
}
