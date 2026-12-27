# Build stage (aligned with Cargo.toml rust-version = "1.88" and Cargo.lock)
FROM rust:1.100-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d AS builder
WORKDIR /src

# Cache dependency compilation separately from application sources.
COPY Cargo.toml Cargo.lock ./
RUN mkdir -p src \
    && printf 'pub fn _dummy() {}\n' > src/lib.rs \
    && printf 'fn main() {}\n' > src/main.rs \
    && cargo build --release --locked \
    && cargo clean --release -p sql-code-intelligence-api

COPY src ./src
RUN cargo build --release --locked

# Runtime stage
FROM debian:bookworm-slim@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates passwd \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home app
WORKDIR /app
COPY --from=builder /src/target/release/sql-code-intelligence-api /usr/local/bin/sql-code-intelligence-api
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/sql-code-intelligence-api"]
