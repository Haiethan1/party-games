Rulesets as code. Apply once the repo is public or on GitHub Pro (private repos on the free plan can't use rulesets):

```
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/develop.json
gh api -X POST repos/Haiethan1/party-games/rulesets --input .github/rulesets/main.json
```

Required checks must have run at least once so GitHub knows their names. The `main` ruleset lets the repo admin role bypass for emergencies (same as ValorantApp).
