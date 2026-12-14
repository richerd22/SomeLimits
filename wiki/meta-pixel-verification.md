# Meta Pixel verification

This is a fresh port of [PR #30](https://github.com/richerd22/SomeLimits/pull/30) onto `784a8e3`, using its ID `1106684958853714` and no-JavaScript image fallback. The old patch instrumented the root and frozen prototype, not the player. Here the PageView is queued on `/play/` only: a redirected visit doesn't wait for Meta or count as two page views. The root HTML is unchanged.

- Chromium reached the editor with the Meta SDK blocked: `PASS root redirect and single Meta PageView queue with SDK blocked`. The test preserves the query and fragment, checks the exact init/PageView queue, and keeps listening for uncaught player errors. This does not verify ingestion in Meta Events Manager.
- All 22 Node regression files passed. The full browser smoke run continued through desktop linked tangent editing, then stopped at `page.reload: Timeout 15000ms exceeded.` while waiting for the linked-workspace reload to commit. The full browser suite is not verified by this run.
- Production physics: `CORE BYTE-MATCH origin/main`. The local matrix matched the downloaded live player on `784a8e3`:

```text
  classic 44.44s / 86 km/h / 286 m
  oval 29.82s / 76 km/h / 229 m
  wild 49.04s / 90 km/h / 334 m
  looper 60.30s / 73 km/h / 295 m
  phaseA 87.25s / 91 km/h / 522 m
  flat 181.49s / 4 km/h / 210 m
PASS: all four preset time+speed fingerprints, custom 47.5m hill, flat crawl, lift/crest, share round-trip
```

Both live paths returned HTTP 200 and byte-matched `origin/main` after the branch push. A feature-branch push doesn't publish to Pages.
