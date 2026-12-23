# Build stage (aligned with Cargo.toml rust-version = "1.88" and Cargo.lock)
FROM rust:1.90-bookworm AS builder
WORKDIR /src

# Cache dependency compilation separately from application sources.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src \
    && printf 'pub fn _dummy() {}\n' > src/lib.rs \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release --locked \
    && rm -rf src target/release/deps/sql_code_intelligence_api* target/release/sql-code-intelligence-api*

COPY src ./src
RUN cargo build --release --locked

# Runtime stage
FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates passwd \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home app
WORKDIR /app
COPY --from=builder /src/target/release/sql-code-intelligence-api /usr/local/bin/sql-code-intelligence-api
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/sql-code-intelligence-api"]
