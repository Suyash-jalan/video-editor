# API (implemented foundation)

| Method | Route    | Result                                                            |
| ------ | -------- | ----------------------------------------------------------------- |
| GET    | /health  | 200 process liveness; no dependency assertions                    |
| GET    | /ready   | 200 all dependencies ready; 503 degraded, per-service diagnostics |
| GET    | /metrics | Prometheus process and bounded-route HTTP request counters        |

The API binds to 127.0.0.1:4000 by default. CORS permits only WEB_ORIGIN. Global
request size is 1 MiB and rate limit is 120/minute per IP. Fastify supplies request
IDs and structured request logs. No arbitrary inbound request ID is trusted.

Authentication, user/project/asset/operations/upload/render/agent endpoints and
WebSockets are not implemented. Their schemas and contracts will be documented
alongside the corresponding phases. `/ready` diagnostics are local-development
information and should be restricted at a production ingress.
