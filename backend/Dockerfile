# Build stage
FROM rust:1.90-bookworm AS builder
WORKDIR /src
COPY . ./
RUN cargo build --release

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
