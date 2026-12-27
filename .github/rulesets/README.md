Rulesets as code. Apply once the repo is public or on GitHub Pro (private repos on the free plan can't use rulesets):

```
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/develop.json
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/develop-review.json
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/main.json
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/release-tags.json
```

Required checks must have run at least once so GitHub knows their names. Every PR needs the owner's approval (CODEOWNERS). The admin role can bypass through a PR (`gh pr merge --admin`), since GitHub does not let authors approve their own. Only the admin can create `v*` tags.
