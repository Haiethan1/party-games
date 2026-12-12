# Kubernetes (k3d / k3s)

> [!NOTE]
> Manifests under `deploy/k8s/` were applied to a throwaway k3s (v1.34, Docker, `rancher/k3s`) and served the app and WebSockets through Traefik. Not yet tried on the NAS.

## Layout

- `deploy/k8s/base/`: Namespace (`party-games`), Postgres `StatefulSet` + headless `Service` + `volumeClaimTemplates` PVC, `server` `Deployment` (`replicas: 1`) + `Service`, `web` `Deployment` (`nginx-unprivileged` on `:8080`) + `Service`, Traefik `Ingress`, `ConfigMap`, `secretGenerator` template, and default-deny `NetworkPolicy` rules.
- `deploy/k8s/overlays/dev/`: Local `k3d` overlay (`party-games-server:dev`, `party-games-web:dev`, `imagePullPolicy: IfNotPresent`, host `localhost`).
- `deploy/k8s/overlays/nas/`: NAS `k3s` overlay with configurable registry/tag and host placeholders.

## Prerequisites

1. Create your gitignored secret env file from the committed template and set a strong `POSTGRES_PASSWORD`:

```sh
cp deploy/k8s/base/.env.secret.example deploy/k8s/base/.env.secret
```

Avoid URL-reserved characters (`@`, `:`, `/`, `?`, `#`) in `POSTGRES_PASSWORD` because `server` constructs `DATABASE_URL` from the secret keys.

## Local Quickstart (k3d)

1. Create a `k3d` cluster mapping host port `8080` to Traefik's port `80` loadbalancer:

```sh
k3d cluster create party-games -p "8080:80@loadbalancer"
```

2. Build local container images and import them into the cluster:

```sh
docker build --target server -t party-games-server:dev .
docker build --target web -t party-games-web:dev .
k3d image import party-games-server:dev party-games-web:dev -c party-games
```

3. Apply the `dev` overlay and wait for rollouts:

```sh
kubectl apply -k deploy/k8s/overlays/dev
kubectl -n party-games rollout status statefulset/postgres
kubectl -n party-games rollout status deployment/server deployment/web
```

4. Open `http://localhost:8080` in your browser.

## NAS Deployment (k3s)

1. Build and push multi-arch images (`linux/amd64`, `linux/arm64`) to your container registry (see [RUNNING.md](RUNNING.md#multi-arch-builds)).
2. Update `deploy/k8s/overlays/nas/kustomization.yaml` and `deploy/k8s/overlays/nas/patch-configmap.yaml`:
   - Replace `ghcr.io/OWNER/...` and `v0.1.0` with your registry/tag.
   - Replace `party-games.TAILNET.ts.net` in both the Ingress JSON patch and `ALLOWED_ORIGINS` with your NAS tailnet MagicDNS or LAN hostname.
3. Ensure `deploy/k8s/base/.env.secret` exists with production Postgres credentials, then apply:

```sh
kubectl apply -k deploy/k8s/overlays/nas
```

4. **Storage:** Postgres uses `volumeClaimTemplates` (`2Gi` `ReadWriteOnce`), which binds to `k3s`'s default `local-path` StorageClass on SSD/NVMe storage.
5. **Traefik timeouts:** upgraded WebSocket connections are long-lived by default. If idle sockets get dropped, raise the entrypoint `respondingTimeouts` through a `HelmChartConfig` in `/var/lib/rancher/k3s/server/manifests/traefik-config.yaml`; per-Ingress timeout annotations do not exist and break the Ingress.

> [!WARNING]
> Keep the cluster tailnet-only until invite-link login (issue #8) lands.

## Known Limits

- **Single server replica:** `server` is pinned to `replicas: 1` because rooms live in memory. Horizontal scaling waits for Phase 6 (Redis room registry and room-affinity routing).
- **No PodDisruptionBudget:** Omitted because single-node `k3d`/`k3s` clusters and single-replica in-memory rooms cannot maintain quorum during voluntary evictions.
- **NetworkPolicy assumptions:** Policies enforce default deny and allow `kube-system` -> `web` (k3s Traefik), `web` -> `server` (`:3001`), `server` -> `postgres` (`:5432`), and DNS egress (`kube-system:53`). Clusters using a different ingress namespace or a CNI that ignores `NetworkPolicy` will need adjustment.
- **Observability:** The Prometheus/Loki/Tempo/Grafana stack (`deploy/observability/`) is Compose-only for now; `OTEL_EXPORTER_OTLP_ENDPOINT` is unset in `server-config`.
