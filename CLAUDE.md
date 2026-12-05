# Travel Tabby

See `PROJECT_SUMMARY.md` for the agreed v1 design, `GLOSSARY.md` for domain language, and `docs/adr/` for recorded decisions.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on g-dominguez/travel-tabby, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Testing approach

Logic with rules you can state up front (money, access and privacy rules) is built test-first with the `tdd` skill. Infrastructure and configuration are built first, then tested, and the deploy is verified. A ticket that mixes both does its logic test-first. Tickets where test-first clearly applies carry the `tdd` label.
