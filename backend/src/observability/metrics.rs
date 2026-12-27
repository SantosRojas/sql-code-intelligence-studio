use std::{
    collections::BTreeMap,
    fmt::Write,
    sync::{
        RwLock,
        atomic::{AtomicU64, Ordering},
    },
};

const DURATION_BUCKETS: &[f64] = &[
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 90.0,
];

const GRAPH_NODE_BUCKETS: &[u64] = &[1, 5, 10, 25, 50, 100, 150];
const GRAPH_NODE_BOUNDS: &[f64] = &[1.0, 5.0, 10.0, 25.0, 50.0, 100.0, 150.0];

#[derive(Default)]
struct HistogramState {
    bucket_counts: Vec<u64>,
    count: u64,
    sum: f64,
}

impl HistogramState {
    fn new(bucket_len: usize) -> Self {
        Self {
            bucket_counts: vec![0; bucket_len],
            count: 0,
            sum: 0.0,
        }
    }

    fn observe(&mut self, value: f64, bounds: &[f64]) {
        for (index, bound) in bounds.iter().enumerate() {
            if value <= *bound {
                self.bucket_counts[index] += 1;
            }
        }
        self.count += 1;
        self.sum += value;
    }
}

/// Bounded-cardinality operational metrics exported in Prometheus text format.
/// Never label metrics with SQL hosts, database names, usernames, or SQL snippets.
pub struct Metrics {
    http_requests: RwLock<BTreeMap<(&'static str, &'static str, u16), u64>>,
    http_duration: RwLock<BTreeMap<&'static str, HistogramState>>,
    sql_operations: RwLock<BTreeMap<(&'static str, &'static str), u64>>,
    parser_requests: RwLock<BTreeMap<&'static str, u64>>,
    dependency_graph_truncated_total: AtomicU64,
    dependency_graph_nodes: RwLock<HistogramState>,
}

impl Default for Metrics {
    fn default() -> Self {
        Self {
            http_requests: RwLock::new(BTreeMap::new()),
            http_duration: RwLock::new(BTreeMap::new()),
            sql_operations: RwLock::new(BTreeMap::new()),
            parser_requests: RwLock::new(BTreeMap::new()),
            dependency_graph_truncated_total: AtomicU64::new(0),
            dependency_graph_nodes: RwLock::new(HistogramState::new(GRAPH_NODE_BUCKETS.len())),
        }
    }
}

impl Metrics {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn record_http_request(
        &self,
        route: &'static str,
        method: &'static str,
        status: u16,
        duration_seconds: f64,
    ) {
        if let Ok(mut map) = self.http_requests.write() {
            *map.entry((route, method, status)).or_insert(0) += 1;
        }
        if let Ok(mut hist_map) = self.http_duration.write() {
            let entry = hist_map
                .entry(route)
                .or_insert_with(|| HistogramState::new(DURATION_BUCKETS.len()));
            entry.observe(duration_seconds.max(0.0), DURATION_BUCKETS);
        }
    }

    pub fn record_sql_operation(&self, operation: &'static str, outcome: &'static str) {
        if let Ok(mut map) = self.sql_operations.write() {
            *map.entry((operation, outcome)).or_insert(0) += 1;
        }
    }

    pub fn record_parser_request(&self, outcome: &'static str) {
        if let Ok(mut map) = self.parser_requests.write() {
            *map.entry(outcome).or_insert(0) += 1;
        }
    }

    pub fn record_dependency_graph(&self, node_count: usize, truncated: bool) {
        if truncated {
            self.dependency_graph_truncated_total
                .fetch_add(1, Ordering::Relaxed);
        }
        if let Ok(mut hist) = self.dependency_graph_nodes.write() {
            hist.observe(node_count as f64, GRAPH_NODE_BOUNDS);
        }
    }

    pub fn render_prometheus(&self) -> String {
        let mut out = String::with_capacity(2048);

        out.push_str("# HELP http_requests_total Total HTTP requests handled by route, method, and status.\n");
        out.push_str("# TYPE http_requests_total counter\n");
        if let Ok(map) = self.http_requests.read() {
            for ((route, method, status), count) in map.iter() {
                let _ = writeln!(
                    out,
                    "http_requests_total{{route=\"{route}\",method=\"{method}\",status=\"{status}\"}} {count}"
                );
            }
        }

        out.push_str("# HELP http_request_duration_seconds HTTP request latency in seconds.\n");
        out.push_str("# TYPE http_request_duration_seconds histogram\n");
        if let Ok(hist_map) = self.http_duration.read() {
            for (route, state) in hist_map.iter() {
                for (index, bound) in DURATION_BUCKETS.iter().enumerate() {
                    let _ = writeln!(
                        out,
                        "http_request_duration_seconds_bucket{{route=\"{route}\",le=\"{bound}\"}} {}",
                        state.bucket_counts[index]
                    );
                }
                let _ = writeln!(
                    out,
                    "http_request_duration_seconds_bucket{{route=\"{route}\",le=\"+Inf\"}} {}",
                    state.count
                );
                let _ = writeln!(
                    out,
                    "http_request_duration_seconds_sum{{route=\"{route}\"}} {:.6}",
                    state.sum
                );
                let _ = writeln!(
                    out,
                    "http_request_duration_seconds_count{{route=\"{route}\"}} {}",
                    state.count
                );
            }
        }

        out.push_str(
            "# HELP sql_operations_total Total SQL metadata operations by operation and outcome.\n",
        );
        out.push_str("# TYPE sql_operations_total counter\n");
        if let Ok(map) = self.sql_operations.read() {
            for ((operation, outcome), count) in map.iter() {
                let _ = writeln!(
                    out,
                    "sql_operations_total{{operation=\"{operation}\",outcome=\"{outcome}\"}} {count}"
                );
            }
        }

        out.push_str("# HELP parser_requests_total Total parser HTTP calls by outcome.\n");
        out.push_str("# TYPE parser_requests_total counter\n");
        if let Ok(map) = self.parser_requests.read() {
            for (outcome, count) in map.iter() {
                let _ = writeln!(
                    out,
                    "parser_requests_total{{outcome=\"{outcome}\"}} {count}"
                );
            }
        }

        out.push_str("# HELP dependency_graph_truncated_total Total dependency graphs truncated at node limit.\n");
        out.push_str("# TYPE dependency_graph_truncated_total counter\n");
        let _ = writeln!(
            out,
            "dependency_graph_truncated_total {}",
            self.dependency_graph_truncated_total
                .load(Ordering::Relaxed)
        );

        out.push_str(
            "# HELP dependency_graph_nodes Number of nodes produced per dependency graph.\n",
        );
        out.push_str("# TYPE dependency_graph_nodes histogram\n");
        if let Ok(hist) = self.dependency_graph_nodes.read() {
            for (index, bound) in GRAPH_NODE_BUCKETS.iter().enumerate() {
                let _ = writeln!(
                    out,
                    "dependency_graph_nodes_bucket{{le=\"{bound}\"}} {}",
                    hist.bucket_counts[index]
                );
            }
            let _ = writeln!(
                out,
                "dependency_graph_nodes_bucket{{le=\"+Inf\"}} {}",
                hist.count
            );
            let _ = writeln!(out, "dependency_graph_nodes_sum {:.0}", hist.sum);
            let _ = writeln!(out, "dependency_graph_nodes_count {}", hist.count);
        }

        out
    }
}

pub fn normalize_route(path: &str) -> &'static str {
    match path {
        "/health" => "/health",
        "/health/live" => "/health/live",
        "/health/ready" => "/health/ready",
        "/metrics" => "/metrics",
        "/api/auth/check" => "/api/auth/check",
        "/api/sql/test" => "/api/sql/test",
        "/api/sql/objects" => "/api/sql/objects",
        "/api/sql/object" => "/api/sql/object",
        "/api/sql/dependency-graph" => "/api/sql/dependency-graph",
        "/api/analyze" => "/api/analyze",
        _ => "other",
    }
}

pub fn normalize_method(method: &str) -> &'static str {
    match method {
        "GET" => "GET",
        "POST" => "POST",
        "OPTIONS" => "OPTIONS",
        "HEAD" => "HEAD",
        _ => "OTHER",
    }
}

#[cfg(test)]
mod tests {
    use super::Metrics;

    #[test]
    fn renders_bounded_prometheus_metrics() {
        let metrics = Metrics::new();
        metrics.record_http_request("/api/analyze", "POST", 200, 0.042);
        metrics.record_sql_operation("search", "ok");
        metrics.record_parser_request("ok");
        metrics.record_dependency_graph(12, true);

        let text = metrics.render_prometheus();
        assert!(text.contains(
            "http_requests_total{route=\"/api/analyze\",method=\"POST\",status=\"200\"} 1"
        ));
        assert!(text.contains("http_request_duration_seconds_count{route=\"/api/analyze\"} 1"));
        assert!(text.contains("sql_operations_total{operation=\"search\",outcome=\"ok\"} 1"));
        assert!(text.contains("parser_requests_total{outcome=\"ok\"} 1"));
        assert!(text.contains("dependency_graph_truncated_total 1"));
        assert!(text.contains("dependency_graph_nodes_bucket{le=\"25\"} 1"));
    }
}
