# Built from the repo root (see docker-compose.yml), because go.mod lives there.
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY src/api/ src/api/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /oblongelement-api ./src/api/cmd/oblongelement-api

# Nothing but the binary, plus the CA certificates it needs to fetch latest.json from GitHub.
FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /oblongelement-api /oblongelement-api
EXPOSE 8090
ENTRYPOINT ["/oblongelement-api", "--addr", "0.0.0.0:8090", "--pings", "/data/pings.jsonl"]
