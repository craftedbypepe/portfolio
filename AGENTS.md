# Development instructions

- Use the existing repository and branch from staging. Keep changes focused; open a PR to staging, do not merge without owner review.
- Read README and docs/portfolio-architecture.md before changes. Consult current approved project requirements in Notion and corresponding Linear issues when authorized access is available.
- Preserve feature IDs and validation gates; record decisions, evidence, blockers and actual status in the existing project records. Do not claim tests or implementation that did not occur.
- Keep domain logic separate from shared packages. Race Engineering was removed (SIE-142); do not restore it from history.
- Use typed contracts and trusted React components. Validate model output locally; never execute model-generated HTML or code.
- No secrets, unlicensed assets or private source documents in git. No paid calls without authorization.
- Use recorded fixtures first. Run relevant build, lint, type-check and test commands; report failures and skipped checks. UI changes require responsive and accessibility checks.
- Keep documentation aligned with actual implementation; label planned features explicitly.
