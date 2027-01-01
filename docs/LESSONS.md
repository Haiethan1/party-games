# Lessons

Lessons from bugs and reviews live in one place.

Use a short heading followed by three lines: `What happened:`, `Do instead:`, and `Link:`. Every entry must link to a merged PR or closed issue; no link, no entry.

When the same mistake happens twice, promote the lesson into CLAUDE.md. CLAUDE.md only imports AGENTS.md, so add the rule to AGENTS.md with owner approval. Also add a test or CI check where possible, following the AGENTS.md rule “Turn corrections into checks.”

## Copy new workspace packages into the server image

What happened: The server image build broke because the Dockerfile copies workspace packages one by one and games/thirteen was missing.  
Do instead: When the server gains a new `packages/*` dependency, add a COPY line for it in the Dockerfile server-build stage; games and package.json files are picked up automatically. apps/server/src/dockerfile.test.ts checks this.  
Link: https://github.com/Haiethan1/party-games/pull/52

## Make tests assert real invariants

What happened: Some checks could pass without testing anything, including a card-count assertion requiring only 0..52 and scenario files with empty sections or empty or misspelled expected keys.  
Do instead: Assert the exact invariant, and make empty or unknown test input fail.  
Link: https://github.com/Haiethan1/party-games/pull/203

## Fix the format of parsed git output

What happened: The test-weakening guard parsed git diff output that user settings such as diff.noprefix and color.diff could change, hiding findings.  
Do instead: When a script parses git output, pass flags that fix the format: --no-color, --no-ext-diff, and explicit prefixes.  
Link: https://github.com/Haiethan1/party-games/pull/264
