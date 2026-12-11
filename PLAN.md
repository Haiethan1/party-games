# party-games — Plan

Online versions of real-life party games (Challenge 24, 13, more later) for friends. Deliberately over-engineered as a learning project: Docker, Kubernetes, OpenTelemetry/Grafana, GitOps, load + chaos testing.

## Decisions
- One monorepo, one platform, many games as plugins.
- Frontend: React + Vite + Tailwind + Motion. **Mobile-first** (most friends join from phones).
- Backend: Node + TypeScript, WebSocket (Socket.IO), server-authoritative. Hand-rolled rooms (not Colyseus) for learning.
- Hosting: self-hosted, exposed with Tailscale Funnel first; k3s on a separate box/VPS later.
- UI quality is a first-class requirement: design system before game screens; use ui-ux-pro-max / ui-styling skills.

## Layout
```
packages/platform   rooms, lobby, reconnect, auth, telemetry
packages/ui-kit     shared design system (tokens, cards, buttons, timers, toasts)
games/challenge24   rules (server) + UI (client)
games/thirteen      rules (server) + UI (client)
apps/web            hub site (React SPA)
apps/server         WebSocket server, loads game modules
deploy/             Dockerfiles, compose, k8s manifests, Grafana dashboards
```

## Game plugin contract (draft)
Server: `rules(state, action, playerId) -> newState`, `viewFor(state, playerId)` (hides hidden info), player count, optional turn timer.
Client: React component receiving `view` and `send(action)`. Register with one line. Revisit when game #3 arrives.

## Phases (each ends playable + observable)
1. **Skeleton:** monorepo, room layer (create/join by code, reconnect via token), Challenge 24, Dockerfile + compose.
2. **Telemetry:** OTel SDK -> Collector -> Prometheus/Loki/Tempo -> Grafana in compose. Metrics: active rooms, connected players, action latency p95, reconnects, rejected moves.
3. **UI foundation:** design tokens + ui-kit, phone and desktop screenshot checks.
4. **Game 13:** pick rule variant, rules test suite, bot players, card UI.
5. **Split services:** lobby-api + game-server, Redis (room registry, pub/sub), Postgres (users, history, action log). Room affinity routing.
6. **Kubernetes:** k3d locally, then k3s on a real node; Tailscale operator ingress; Helm/Kustomize; probes, HPA, PDB.
7. **GitOps/CI:** GitHub Actions -> GHCR -> Argo CD/Flux; sealed-secrets/SOPS; cert-manager; OpenTofu for infra.
8. **Hardening:** k6 load tests with bots, chaos (kill pods mid-game), event-sourced replays, OIDC auth, rate limiting.

## Delegation
- agy (Gemini): Dockerfiles, compose stack, Grafana dashboard JSON, k6 scripts, 13 rules test suite, lobby UI scaffolding, card-face SVGs / visual direction candidates.
- Claude: plugin interface, room-affinity routing, reconnect logic, hidden-hand filtering, k8s manifest review, final UI review.

## Open questions
- 13 rule variant (Southern/Northern, suit order, bomb rules).
- Where the always-on box lives (spare laptop vs VPS).
