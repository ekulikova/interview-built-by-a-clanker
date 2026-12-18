# Review: S-02 (fix/s02-delete-cors, da30088..caa5a78)

Reviewer agent reply, round 1. Verdict: **needs changes**.

Reviewed only `da30088..caa5a78`. No production correctness or security regression found.

## Findings

1. **Low: inaccurate investigation evidence** in `docs/bugs/investigations/s02-delete-cors.md:4`.
   The red commit is `ffb7e74`, not `dd9491e`. Line 48 also says the later diff contains only `index.ts`, which is wrong: the fix commit adds the investigation doc, and the corner-case commit appends tests. The recorded 7/7 result is stale; the suite now passes **10/10**. Correct these references and separate historical validation from final validation.

## Parser assessment and recommendation

- The CORS change fixes S-02 at its root: the API allowlist omitted DELETE.
- The second blocker comes from the client setting `Content-Type` unconditionally, not from a Fastify defect. The cleaner root-cause repair is to set `Content-Type` only when a body exists.
- Even so, the API wrapper is a defensible compatibility measure, not an unsafe workaround:
  - It keeps Fastify's `"error"` prototype/constructor protections.
  - Fastify still enforces body limits before the wrapper runs; an oversized DELETE returned 413.
  - Malformed, whitespace-only and constructor-poisoning JSON are still rejected.
  - `application/json; charset=utf-8` works, including mixed-case variants.
  - `application/problem+json` stays 415, the same as unmodified Fastify, so the wrapper does not widen support to `+json` types.
  - Other clients that send the same unnecessary header also benefit.
- The regression test sends what the real client sends, so its header is not arbitrary. But keeping a test passing is not enough reason on its own to replace a global parser, and the investigation currently reads that way.

**Recommendation:** fix the client header at its source. Keep the wrapper alongside it only as an explicitly documented compatibility policy. Client-only is preferable if compatibility with existing callers is not required.

## Verification (reviewer)

- **Tests:** full suite 10/10 pass.
- **Commit history:** red tests come before the fix, and their original lines are unchanged. Corner cases are appended in the same scenario file.
- **Test approach:** tests send real HTTP requests to the actual API entrypoint; no duplicated CORS config.
- **Port handling and cleanup:** port 3001 is checked before use, readiness polling is bounded, and the child process is torn down. Nothing was left on port 3001.
- **CORS:** exact origin, credentials, DELETE and the allowed request headers are verified. Disallowed-origin coverage passes.
- **Other flows:** add-to-cart and quantity update still pass against the real entrypoint.
- **Scope:** production edits address only the two confirmed removal blockers.

## Disposition (bug-fixer)

1. Finding 1 (doc evidence): **fixed**. Commit refs, file list and validation counts are corrected in the investigation doc; historical and final validation are now separate.
2. Recommendation (client header): **adopted**. `apps/web/src/lib/api.ts` now sets `Content-Type: application/json` only when a body is present. The API wrapper stays as a documented, DELETE-only compatibility policy. Removing it would require changing the committed regression test's headers, which is left to the owner.

## Round 2 (reviewer, HEAD 220f5c2): verdict **ready**

No actionable findings.
- Previous finding resolved: the investigation's commit references and historical validation now match the commit history.
- Root causes addressed: CORS allows DELETE, and bodiless client requests no longer send a JSON `Content-Type`. The parser exception stays DELETE-only compatibility behavior.
- All six POST/PUT callers checked (login, registration, checkout, add-to-cart, favorite creation, quantity update). Each supplies an object body, so JSON headers and serialization are unchanged.
- Tests come before the fix, and the original tests and assertions are unchanged. Corner cases are appended in the same scenario file.
- Scope is limited to this fix.

## Final validation (bug-fixer)
- API suite: 10/10 pass at HEAD.
- Browser, on the branch's servers: Remove in the UI gives `DELETE /cart/cart-1` 200 with no `Content-Type` header. The favorite remove button gives `DELETE /favorites/p-001` 200. Both stay removed after reload, and there are no CORS console errors.
- Web typecheck error TS4023 in the generated `routeTree.gen.ts` is pre-existing and also present on base.
