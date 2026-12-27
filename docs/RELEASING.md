# Releasing

```
feature branch PG-N  -->  PR into develop  -->  (accumulate)  -->  PR develop -> main  -->  tag vX.Y.Z  -->  deploy
```

- **There are no tags or releases yet.** Until the first release, the NAS follows `develop` images (`${TAG:-develop}`).
- **develop** is integration: every PR lands here after CI is green.
- **main** is what is (or can be) deployed. Only a PR from `develop` is accepted (CI checks this). Merge it with a merge commit.
- **Tag every merge to main** with a semver tag (`v0.1.0`, start at 0.x until friends use it daily) and create a GitHub Release: `gh release create vX.Y.Z --target main --generate-notes`.
- **Once releases exist, deploys come from tags**, never from branches (`v*` tags also move `latest`). Rolling back means redeploying the previous tag. Until the first release, CI publishes branch images tagged `develop`, which the NAS pulls.
- Until the GitOps pipeline exists (#12), deploying on the NAS is manual: pull the images (`develop` until the first release, then a version tag) and run `up -d` with `nas-compose.yaml`. After #12: tag push builds multi-arch images to GHCR, and Argo CD/Flux rolls the new tag out.
- Hotfix: branch from `main` as `PG-N`, PR into `develop` as usual; for emergencies, the repo owner may bypass on `main` (the ruleset allows the admin role) and must back-merge into `develop`.

The release PR, and each NAS update before the first release, lists every `## Check before release` section from the
PRs merged since the last one (`gh pr list --state merged --base develop --json number,title,body`). Merging into
`develop` publishes `develop` images, so go through that list before pulling.

## Day to day: the PC first, then the NAS

The dev PC is for development; the NAS is what friends play on. Nothing runs on the NAS until it has run in Docker on the PC.

1. Merge the PR into `develop` and wait for CI's `publish` job: the NAS pulls the images it builds.
2. On the PC, run that `develop` in Docker and try the change at `http://localhost:8080`:
   ```sh
   git switch develop && git pull
   docker compose up -d --build
   pnpm smoke
   ```
   `pnpm smoke` drives the running stack over Socket.IO (private room, turn timer, cancel, pool) and must print `SMOKE OK`. Then the owner clicks through the change by hand in a browser (manual QA) and says it is fine. There is no rush to update the NAS: batching several merges into one tested update is better than updating after each.
3. Only after the smoke test passes **and** the owner has done manual QA, update the NAS from `<project-folder>` (first install: [NAS.md](NAS.md); Docker-app installs: [NAS.md](NAS.md#updating)):
   ```sh
   sudo docker compose -f nas-compose.yaml pull
   sudo docker compose -f nas-compose.yaml up -d
   ```

The NAS gets whatever `develop` is at when it pulls, so merge nothing else between steps 2 and 3. If `deploy/nas-compose.yaml` itself changed, follow [NAS.md](NAS.md#updating-nas-composeyaml) and keep the password.
