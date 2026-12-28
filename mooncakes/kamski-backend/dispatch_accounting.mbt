/// Post-handler gate accounting (B-19, B-21): failures record only
/// on a declared error, resetOnSuccess clears only its own bucket,
/// and idempotency completion failure never changes the response.

///|
async fn account_gates(
  state : DispatchState,
  _endpoint : Endpoint,
  gate : GateState,
  outcome : GateOutcome,
  response : @core.Response,
) -> Unit {
  for (limit, bucket) in gate.buckets {
    match outcome {
      GateDeclaredError =>
        if limit.counting == CountFailures {
          match
            limit.store.record(
              bucket,
              limit.window_seconds * 1000L,
              state.ctx.now_ms,
            ) {
            Err(error) =>
              report_error(
                state,
                "store_failed",
                error.message(),
                response.status,
              )
            Ok(_) => ()
          }
        }
      GateSuccess =>
        if limit.reset_on_success {
          match limit.store.reset(bucket) {
            Err(error) =>
              report_error(
                state,
                "store_failed",
                error.message(),
                response.status,
              )
            Ok(_) => ()
          }
        }
      GateFailure => ()
    }
  }
  match gate.claim {
    Some((declared, store_key, claim_id)) =>
      match outcome {
        GateFailure =>
          match declared.store.release(store_key, claim_id) {
            Err(error) =>
              report_error(
                state,
                "store_failed",
                error.message(),
                response.status,
              )
            Ok(_) => ()
          }
        _ =>
          if response.body.length().to_int64() > declared.max_response_bytes {
            match declared.store.release(store_key, claim_id) {
              Err(error) =>
                report_error(
                  state,
                  "store_failed",
                  error.message(),
                  response.status,
                )
              Ok(_) => ()
            }
          } else {
            let entries = response.headers
              .entries()
              .filter(fn(entry) {
                entry.0 != "set-cookie" &&
                entry.0 != "x-request-id" &&
                !entry.0.has_prefix("access-control-") &&
                entry.0 != "vary"
              })
            let stored : @stores.StoredResponse = {
              status: response.status,
              headers: @core.Headers::new(entries),
              body: response.body,
            }
            match
              declared.store.complete(
                store_key,
                claim_id,
                stored,
                declared.completed_ms,
                state.ctx.now_ms,
              ) {
              Err(error) =>
                report_error(
                  state,
                  "store_failed",
                  error.message(),
                  response.status,
                )
              Ok(false) =>
                report_error(
                  state,
                  "idempotency_complete_lost",
                  "the claim lease expired before completion was recorded",
                  response.status,
                )
              Ok(true) => ()
            }
          }
      }
    None => ()
  }
}
