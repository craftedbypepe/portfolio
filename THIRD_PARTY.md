# Third-party data and licences

The current tree contains **no third-party source code or datasets** beyond normal npm dependencies (see each `package.json` and `bun.lock`). Add a row here, and to the Notion Licensing & Paid Resources Register, before committing any dataset, image or fixture derived from a third-party source.

| Data   | Used for | Licence | Credit |
| ------ | -------- | ------- | ------ |
| (none) |          |         |        |

## Historical note: Race Engineering (removed 2026-12-01, SIE-142)

The retired Race Engineering prototype lives only in git history (commits up to `85f4d98`). Those commits contain converted session data with its own terms, which still apply to anyone who checks out that history:

- F1 25 session recordings from [SpeedHQ/RaceIQ](https://github.com/SpeedHQ/RaceIQ): AGPL-3.0, data only. Credit: "Data: F1 25 session recordings from SpeedHQ/RaceIQ (AGPL-3.0)".
- Race exports from [linuz90/f1-telemetry-viewer](https://github.com/linuz90/f1-telemetry-viewer): MIT.
- Unofficial project. Not affiliated with, endorsed by or connected to Formula 1, the FIA, EA Sports, Codemasters or any team.

No RaceIQ code was ever copied; `scripts/check-licence-guard.sh` still enforces that in CI.
