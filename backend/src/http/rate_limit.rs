use std::{collections::HashMap, sync::Mutex, time::Instant};

const MAX_TRACKED_KEYS: usize = 10_000;

struct Bucket {
    tokens: f64,
    last_refill: Instant,
}

/// Bounded-memory per-client token-bucket rate limiter.
pub struct RateLimiter {
    refill_per_second: f64,
    burst: f64,
    buckets: Mutex<HashMap<String, Bucket>>,
}

impl RateLimiter {
    pub fn new(requests_per_minute: u32, burst: u32) -> Self {
        Self {
            refill_per_second: f64::from(requests_per_minute.max(1)) / 60.0,
            burst: f64::from(burst.max(1)),
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Consumes 1 token for `key`. Returns `Ok(())` or `Err(retry_after_seconds)`.
    pub fn check(&self, key: &str) -> Result<(), u64> {
        let now = Instant::now();
        let mut map = match self.buckets.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };

        if map.len() >= MAX_TRACKED_KEYS && !map.contains_key(key) {
            let stale_cutoff = (self.burst / self.refill_per_second).max(60.0);
            map.retain(|_, bucket| {
                now.duration_since(bucket.last_refill).as_secs_f64() < stale_cutoff
            });
            // Evict the least recently active bucket instead of clearing the map,
            // which would reset well-behaved clients' token budgets too.
            while map.len() >= MAX_TRACKED_KEYS {
                let Some(oldest_key) = map
                    .iter()
                    .min_by_key(|(_, bucket)| bucket.last_refill)
                    .map(|(key, _)| key.clone())
                else {
                    break;
                };
                map.remove(&oldest_key);
            }
        }

        let bucket = map.entry(key.to_string()).or_insert_with(|| Bucket {
            tokens: self.burst,
            last_refill: now,
        });

        let elapsed = now.duration_since(bucket.last_refill).as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * self.refill_per_second).min(self.burst);
        bucket.last_refill = now;

        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            Ok(())
        } else {
            let needed = 1.0 - bucket.tokens;
            let retry_after = (needed / self.refill_per_second).ceil().max(1.0) as u64;
            Err(retry_after)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::RateLimiter;

    #[test]
    fn enforces_burst_and_returns_retry_after() {
        let limiter = RateLimiter::new(60, 2);
        assert!(limiter.check("10.0.0.1").is_ok());
        assert!(limiter.check("10.0.0.1").is_ok());
        let retry_after = limiter.check("10.0.0.1").unwrap_err();
        assert!(retry_after >= 1);
        // Independent client key still has tokens.
        assert!(limiter.check("10.0.0.2").is_ok());
    }

    #[test]
    fn evicts_oldest_bucket_at_capacity_without_resetting_recent_clients() {
        let limiter = RateLimiter::new(60, 2);
        for index in 0..(super::MAX_TRACKED_KEYS - 2) {
            assert!(limiter.check(&format!("filler-{index}")).is_ok());
        }
        // Exhaust a recent client's burst right before hitting the capacity ceiling.
        assert!(limiter.check("recent-client").is_ok());
        assert!(limiter.check("recent-client").is_ok());
        assert!(limiter.check("recent-client").is_err());
        assert!(limiter.check("last-filler").is_ok());

        // Inserting one more key must evict the oldest bucket, not clear the whole map.
        assert!(limiter.check("new-client").is_ok());
        assert!(limiter.check("recent-client").is_err());
    }
}
