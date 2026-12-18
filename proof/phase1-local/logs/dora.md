# DORA metrics: mini4141/ts-event-saga-backend

Generated 2026-12-18T05:04:52.532Z from the GitHub API: 5 completed `ci` runs (3 on main), 1 incident issue(s).

| Metric | Value | Band | Basis |
|---|---|---|---|
| Deployment frequency | 14.0 per week (2 green main runs over 1.0 days) | elite (on demand) | green `ci` run on main = deployable release |
| Lead time for changes | 6 min (median of 2) | elite (< 1 day) | commit time -> green run finished |
| Change failure rate | 33% (1 failed of 3) | low | failed `ci` runs on main |
| Time to restore service | 10 min (median of 1) | elite (< 1 hour) | 1 issue(s) labelled `incident` |

Incidents:

- #1 Contract break: orders expects capturedAt on payment holds (opened 2026-12-18T04:39:54Z, closed 2026-12-18T04:49:56Z)

Failed runs:

- demo/broken-contract: test: orders expects capturedAt on the hold (contract change payments does not honour) (https://github.com/mini4141/ts-event-saga-backend/actions/runs/50226321428)
- main: feat: saga services, outbox relay, contracts, drills, chart and infra (https://github.com/mini4141/ts-event-saga-backend/actions/runs/50224391339)
