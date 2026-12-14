# Releasing

```
feature branch PG-N  -->  PR into develop  -->  (accumulate)  -->  PR develop -> main  -->  tag vX.Y.Z  -->  deploy
```

- **develop** is integration: every PR lands here after CI is green.
- **main** is what is (or can be) deployed. Only a PR from `develop` is accepted (CI checks this). Merge it with a merge commit.
- **Tag every merge to main** with a semver tag (`v0.1.0`, start at 0.x until friends use it daily) and create a GitHub Release: `gh release create vX.Y.Z --target main --generate-notes`.
- **Deploys come from tags**, never from branches, except testing before the first release (images tagged `develop`). CI publishes images tagged with the branch or version (`v*` tags also move `latest`). Rolling back means redeploying the previous tag.
- Until the pipeline exists (#12) deploying is manual on the home server: pull the tagged images and `docker compose up -d`. After #12: tag push builds multi-arch images to GHCR, and Argo CD/Flux rolls the new tag out.
- Hotfix: branch from `main` as `PG-N`, PR into `develop` as usual; for emergencies, the repo owner may bypass on `main` (the ruleset allows the admin role) and must back-merge into `develop`.
