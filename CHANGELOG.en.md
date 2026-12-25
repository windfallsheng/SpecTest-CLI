# Changelog

## 0.9.6 (2026-12-25)

### New (requirement-source snapshot: copy as the source of truth, SpecTest runs standalone)

- **Requirement-source snapshot copy**: before gen, the speccore iteration's `010-requirements/` (split feature units) + `020-specs/` (analysis artifacts + requirements/ clarifications) are copied wholesale into the iteration-layer `.spectest/iterations/{iteration}/spec-snapshot/`, so SpecTest can run its own pipeline without speccore
- **Rerun overwrite sync**: every pipeline rerun overwrites the same files with a full-directory copy (copy wins); content hashes are compared against the previous snapshot and a diff count is reported (source-side deletions included) — when the two sides diverge, overwrite is the sync; logs distinguish first copy / diff overwrite / unchanged
- **Snapshot-first read chain**: findIterationDir reads spec-snapshot first (copy wins), falling back to the speccore live source only when no snapshot exists (backward-compatible with legacy workspaces and pre-handoff states); snapshot sync intentionally looks only for the live source to avoid a self-copy loop
- **AC parsing format defense**: matchACLine gains a colon-less checkbox variant (e.g. `- [ ] AC-1 description`), so AI-generated format drift no longer mislabels specs as gaps

### Tests

- New spec-snapshot suite (5 cases: first copy / overwrite-refresh exact changed count / snapshot-first read chain / live-source fallback / no-source standalone run); full suite 317 passed + 2 conditional skips
- Real CLI end-to-end drill across four scenarios (first copy → source-change overwrite sync 3 diffs → unchanged → source-deleted standalone run)


## 0.9.5 (2026-12-25)

### New (fully self-contained iteration dirs: plans/bugs/reports per iteration)

- **Test plans per iteration**: `spectest plan` lands at `.spectest/iterations/{iteration}/plans/` instead of `.spectest/plans/`, self-contained alongside cases/matrix
- **Bugs per iteration**: `spectest bug` (create/close/list) lands at `.spectest/iterations/{iteration}/bugs/` instead of `.spectest/bugs/`; close search chain (current iteration → legacy global layer → all-iterations fallback); gate bug check and metrics bug aggregation read the iteration layer (legacy global layer kept read-only)
- **Reports per iteration**: report/summary/impact/gap/coverage/run reports all land under `.spectest/iterations/{iteration}/reports/` (the old `reports/{iteration}/` sub-layer is merged in, one layer removed); test-execute SKILL and docs-gen path wording synced
- **Legacy data migration**: gen prebuild auto-migrates global-layer assets — plans by filename iteration, bugs by the record iteration field (legacy records without the field go to the current iteration), reports by filename/subdirectory; impact-*.md and other iteration-agnostic reports stay in the global layer read-only; migration is idempotent (source disappears after move; existing targets are skipped)
- **init dirs slimmed**: new workspaces no longer pre-create global-layer reports/plans/bugs (all writers are on the iteration layer; the global layer only serves legacy reads)
- **archive naturally complete**: archive snapshots the whole iteration tree (plans/bugs/reports included, no extra logic needed)

### Tests

- New legacy-asset migration test (plans/bugs/reports distribution + INDEX rebuild + impact retention + idempotency); 5 step7-metrics cases updated to iteration-layer semantics; full suite 312 passed + 2 conditional skips
## 0.9.4 (2026-12-25)

### New (per-iteration case storage + fix-regress loop)

- **Case assets stored per iteration**: suite landing moves from `.spectest/GLOBAL/cases` (global layer) to `.spectest/iterations/{iteration}/cases` (iteration layer), one-to-one with speccore iteration dirs; matrix execution facts written to the same layer; GLOBAL/cases kept as a read-only legacy compatibility layer
- **Legacy migration + cross-iteration inheritance**: prebuild moves GLOBAL/cases hits to the current iteration cases, merges legacy iteration-layer suites, and copies cases from other iterations (cross-iteration reuse), with honest migration logs
- **Fix→regress loop playbook**: gate failure outputs the `[SPECTEST_FIX_LOOP]` loop playbook (locate → back to speccore fix → spectest regress → re-gate → loop up to max_fix_rounds); regress failure outputs the same loop hint; test-gate / test-regress SKILLs gain a "fix→regress loop rules" section

### Tests

- suite-skeleton tests updated to the new iteration-layer semantics, plus 2 migration tests (GLOBAL→current iteration, iteration-layer suites→current iteration); full suite 311 passed + 2 conditional skips
## 0.9.3 (2026-12-24)

### New (speccore development → spectest testing closed loop)

- **ask trigger reinforcement**: "全量测试 / 全量回归" (full test/full regression) → `run` full regression (no longer misrouted to regress); "只测/测一下/测试一下 XX 模块" → `run --unit` with automatic module name extraction
- **`spectest run -i <iteration> --scope done` completion scoping**: reads SpecCore 030-tasks `.meta/status` (group + subtask level); only strictly-completed units (all done) enter the test scope, each advancing the three-layer chain; natural language "测这次开发完成的模块" goes straight there
- Strict completion: any non-done subtask disqualifies the unit; missing 030-tasks / no completed units / completed units without 020-specs specs are reported honestly, never invented
- Single source of truth in SpecCore: located via project.specCoreDir (v0.9.2), zero guessing for independent workspaces

### Tests

- 11 new — spec-core-tasks completion reading 5 (strict judgment / honest missing / linked locating) + ask-intent triggers 5 + param extraction 1; full suite 310 passed + 2 conditional skips; smoke v093 10 assertions all green (triggers 4 / scoping & leak guard 3 / missing report / help)

## 0.9.2 (2026-12-23)

### New (project-level link: zero-guess SpecCore location for independent workspaces)

- **`.spectest/config.yaml` gains `project.specCoreDir`**: when the test workspace is fully separated from the SpecCore project (not inside/nearby), declare the linked SpecCore project root (absolute or workspace-relative); spectest resolves platforms / iteration dir / 020-specs with zero guessing
- **`spectest init --register <SpecCore dir>` dual write**: global registry (for speccore done reverse lookup, existing) + this workspace's config.yaml `project.specCoreDir` (for spectest forward lookup, new); uninitialized workspaces register the global entry only with an honest hint
- **Unified resolution chain `resolveSpecCoreDir`**: config project link → nearby lookup (up to 3 levels, fallback) → null with honest report; docs platform extraction and iteration create probing both use it; mixed-layout zero-config behavior unchanged
- config dot-path gains `project.specCoreDir` (`spectest config set project.specCoreDir <dir>`)

### Tests

- 9 new — spec-core-link unified chain 8 (project check / nearby 3-level / config link priority / stale link fallback / relative path / linkSpecCoreDir preserves config / non-SpecCore error) + docs-gen independent-workspace linked platforms 1; full suite 299 passed + 2 conditional skips; smoke 10 assertions (independent init / dual write / linked iteration hit / linked platforms / mixed-layout fallback)

## 0.9.1 (2026-12-23)

### Fix (init / init --update deploying 0 skills)

- **Skill source dir path mismatch**: original logic only joined `../../.agents/skills` (source-tree layout); the published package files exclude root `.agents` (actually at `dist/.agents/skills`), so `existsSync` was always false and 0 skills were silently deployed. Now dual-form fallback: prefer `dist/.agents/skills` (published form), fall back to repo-root `.agents/skills` (dev form)
- **slash command source dirs use the same dual-form fallback**: prefer `dist/templates/slash-commands`, fall back to package-root `templates/slash-commands`

## 0.9.0 (2026-12-09)

### New (baseline test document set — docs command)

- **`spectest docs` five baseline documents**: test strategy STRATEGY.md / cross-platform business flow map FLOW_MAP.md / regression smoke set SMOKE_SET.md / non-functional baseline NFR_BASELINE.md / test data dependency graph DATA_DEPENDENCY.md, landing in `.spectest/GLOBAL/docs/` (global layer, cross-iteration principles)
- **Two-way split**: SMOKE_SET fully deterministic (scans all priority=high cases in GLOBAL/cases, grouped by platform, with dependency/DB-assertion markers; zero P0 reports honestly with a backfill hint); the other four scaffolds carry a "⚙️ facts" section (platform list / type distribution / suite table / cross-platform dependency clues / dbCheck table names / extract variables / fixtures / environments) plus an "✍️ AI fill" section ([SPECTEST_PROMPT] relay; `docs --apply` checks completion, uncleared TODO → exitCode 10)
- Fact extraction covers: GLOBAL/cases case assets (dependsOn cross-platform clues, dbCheck query table extraction, deduped extract variables), recursive fixtures listing, environments listing, and PROJECT.yaml-declared uncovered platforms (searches up to 3 levels for the .speccore root)
- `--parts` partial generation (strategy/flows/smoke/nfr/data, with `p0` alias); ask dictionary adds 14 triggers + 6 patterns ("test docs / smoke set / P0 set / business flow map / NFR baseline / data dependency graph", intent library now 27)

### Tests

- 13 new — docs-gen engine 10 (full fact extraction / empty workspace no-crash / smoke per-platform summary & zero-P0 hint / strategy facts / flows cross-platform clues / nfr stats / data table & variable extraction / apply pending & filled checks) + hitCases 3 rows (generate test docs / produce smoke set / test strategy outline → docs high); full suite 290 passed + 2 conditional skips

## 0.8.1 (2026-12-09)

### Changes (ask intent recognition covers v0.8.0 capabilities)

- The ask dictionary adds v0.8.0 trigger words to `run`/`contract-run`: "database assertion" / "DB assertion" / "dependency orchestration" / "dependency order" (both trigger and pattern hits): "run the case with a database assertion" routes straight to run (80% high), "run contract cases in dependency order" still routes to contract-run (contract context wins)

### Tests

- 3 new hitCases rows — database-assertion case run → run high / database state assertion → run medium / dependency-order contract run → contract-run high; full suite 277 passed + 2 conditional skips

## 0.8.0 (2026-12-09)

### New features (DB state assertion + case-level dependency orchestration)

- **`dbCheck` DB state assertion**: a case declares `dbCheck: { query, expect }`; after the contract execution passes (HTTP ok) the DB state is queried and compared — a failed assertion fails the case. Three honest channels in order: a `database` section in environments/{env}.yaml (mysql/postgres) uses the direct-connect channel (mysql2/pg lazy-loaded, honestly reports the missing driver and suggests npm i); an `exec` command uses the command channel (stdout one record per line, TAB-separated columns); neither → `[SPECTEST_PROMPT]` AI relay for manual confirmation (case becomes skipped, never misjudged as failed). expect supports row count/range, equals column comparison, expectNotExists
- **`dependsOn` case-level dependency orchestration**: a case declares `dependsOn: [case ID]`; within one execution set cases run in Kahn topological order; self-dependency / missing dependency / cycles are statically blocked and honestly written back to the matrix; a failed/blocked predecessor cascades to block dependents (root cause is the predecessor, not counted as failed — no cascading false failures)
- **`extract` response extraction + `{{var}}` placeholders**: `extract: { bookingId: "$.data.id" }` extracts by dot path (array index supported); `{{var}}` placeholders in body/query/dbCheck are resolved before the request, missing vars reported honestly
- Contract execution results and the three-level reports now include the blocked count/reasons and dbChecks DB assertion details (SUMMARY layer-2 row, external-case section, HTML versions; the matrix records the blocked status)
- External case direct-run (--case-file) gains the same dependsOn/dbCheck/extract powers (blocked cases shown honestly, never misjudged as passed)

### Tests

- 32 new cases — case-topo topology 8 (order / missing dep / self-dep / cycle / cascade / out-of-cycle depending on cycle) + db-check three channels 10 (path extraction / placeholder resolution / direct-connect missing driver / exec TSV / relay / assertion comparison) + schema/environment 5 + step5-execution +2 (database section parsing) + dependency & DB assertion end-to-end 5 (full chain / cascade blocked / dbCheck exec / assertion failure / relay to manual) + report rendering 2 (SUMMARY blocked & DB assertion / external blocked not misjudged); full suite 273 passed + 2 conditional skips

## 0.7.1 (2026-12-09)

### Changes (init semantics refactor, aligned with speccore)

- **`init` only initializes the workspace**: `spectest init` creates just the `.spectest/` directory (config/environments/reports skeleton) and no longer initializes iterations; `--iteration` is deprecated (legacy scripts still work: auto-bind + migration warning)
- **New `spectest iteration create -n <iteration>`**: aligned with `speccore iteration create` — creates the `.spectest/iterations/{iteration}/` anchor + binds currentIteration; if the SpecCore iteration dir (020-specs) is missing it reports the gap honestly and suggests `speccore iteration create` first
- init's next-steps output now suggests `spectest iteration create -n <iteration>`; when `.speccore/local/context.json` is detected it prints the recognized iteration
- The ask engine now understands "create iteration / bind iteration" (intent library grows to 26)

### Tests

- 5 new cases — iteration create (anchor+bind / SpecCore iteration present / uninitialized rejection / idempotent / empty-name rejection); 241 passed + 2 conditional skips

## 0.7.0 (2026-12-09)

### New features (source-code-aware test generation, three levels)

- **L1 tech spec handoff**: the gen relay prompt automatically carries the platform TECH.md full text (tech spec section) + source path hints (.speccore/PROJECT.yaml code_path auto-located, hinted only when the dir exists); the host AI reads the implementation to add unconventional scenarios
- **L2 whitebox scan (`gen --code-dir <dir>`)**: line-level heuristic source scan (branch / exception / boundary constants / leftover markers / compat layer / feature flag / retry / concurrency lock — 8 categories); the structured whitebox list feeds the relay AI (cases tagged `whitebox`); skips node_modules/tests etc., capped at 15 per category to keep the prompt lean
- **L3 coverage-driven case completion (`coverage` command, alias `cov`)**: detects the host framework (vitest/jest/pytest) → runs tests with coverage → parses istanbul json-summary / pytest coverage.json → gap filtering (line/branch < 80%) → writes COVERAGE.md + COVERAGE.html (reports/{iteration}/COV-{runId}/) → `[SPECTEST_PROMPT]` relays the AI to write host-framework tests for uncovered branches; honestly reports missing host framework / coverage deps
- The ask engine now understands "coverage", "uncovered branches", "generate cases with source code"; intent library grows to 25

### Tests

- New 14 cases — relay-prompt source-aware 5 (TECH.md into prompt / missing TECH.md doesn't break / PROJECT.yaml code_path hint / missing code_path no hint / external channel null) + code-scan whitebox 4 (category extraction / location info / missing dir / empty dir) + coverage 5 (istanbul parse / pytest parse / gap filtering / md+html report written / no-gap wording); full suite 236 passed + 2 conditional skips

## 0.6.0 (2026-12-09)

- `run` module-level filtering end-to-end (`--unit`): static verify / contract execution / host framework / reports all narrow to one unit (slug or unit name); the report focuses on that module
- Three-level reports get HTML dual format: every round also writes HTML files one-to-one with the md (`index.html` aggregate nav + `SUMMARY.html` + `modules/*.html` + `CASES.html`, inline styles, zero external deps)
- Test-mode switches (`--smoke` / `--ai`): `--smoke` smoke mode (contract layer narrowed to P0 high-priority fast pass, host framework layer skipped, report tagged smoke); `--ai` AI visual verification (report carries `AI_PLAYBOOK.md` natural-language script; the host AI executes it in a browser and writes conclusions into `AI_RESULT.md` in the same dir — rerunning report generation merges it into the AI section)
- External case file direct run (`--case-file`): user-provided case files (single-case YAML / `cases:` list / YAML array) pass zod validation + project-wide ID uniqueness check and then run the contract layer only; read-only direct run — no matrix writes, no pollution of project facts; the report gets a dedicated section (SUMMARY external section + `modules/{platform}-external.md/html` module report + merged into CASES.md); `--platform` explicitly mounts the platform, otherwise extracted from the case ID (matrix combination disambiguation when the platform name contains hyphens)
- New skill `test-execute` (18th thin orchestration skill): input three-choose-one (user case file / user description / one iteration module) + composable multi-select test modes (regular / smoke / AI visual) + reports guaranteed (md + html); the ask engine now also understands "run smoke", "AI visual verification", "run tests with case file xxx", "run tests for module xxx"

- New 8 tests — loadExternalCases 6 cases (single-case parse / cases list / project-ID collision rejected / in-file duplicate rejected / missing testData rejected / --platform override) + external case report 2 cases (SUMMARY external section + external module report md/html written / CASES.md merged); full suite 222 passed + 2 conditional skips

## 0.5.2 (2026-12-09)

- Every test round gets a report (run auto-writes a three-level report when the pipeline ends, success or failure): `reports/{iteration}/RUN-{runId}/SUMMARY.md` overall report (three-layer pipeline verdict + overall stats + per-module summary table with module report links); `modules/{platform}-{unit}.md` module-level report (module stats card on top + case details below); `CASES.md` one-to-one global detail (every case in the project on one line: ID/module/name/AC/status); the runId ties run records to report dirs; the `report` command remains for manual regeneration
- Case IDs are globally unique project-wide (platform-level uniqueness comes free from the `TS-{platform}-...` prefix): apply scans existing ID ownership in the global layer before write-back and rejects cross-suite reuse of the same ID (idempotent updates within one suite unaffected); gate gains a 9th check "case ID globally unique" that fails outright on cross-suite duplicates
- New 9 tests — run-report 5 cases (three files written / SUMMARY three-layer chain and module table / module stats-above details-below / CASES one-to-one / failed pipeline still writes) + apply uniqueness 2 cases (cross-suite duplicate rejected / same-suite idempotent) + gate uniqueness check 2 cases (no duplicates pass / cross-suite blocked); full suite 214 passed + 2 conditional skips

## 0.5.1 (2026-12-09)

- Multi-project handoff directory zero-guess location (aligned with SpecCore v8.3.405 three-tier resolution): `gen` gains `--project-dir <dir>` to run without cd — one command carrying both paths (manifest + workspace) from inside the SpecCore dir; `init` gains `--register <SpecCore project path>` to write the global registry `~/.spectest/projects.json` (idempotent overwrite, other project entries kept) so speccore done can locate this workspace; `--handoff` reverse-checks the declared SpecTest workspace against the current dir and warns on mismatch (guards against switching to the wrong workspace); handoff-reader parses the "SpecTest workspace" header metadata
- Deployment status awareness (aligned with SpecCore v8.3.405 handoff contract upgrade): handoff-reader parses section three deployment status (env / deploy time / per-platform commits) and the "target test env" header anchor; `gen --handoff` prints ready/not-ready hints and writes the manifest-declared env into `pipeline.defaultEnv` (`run` no longer needs `--env`); `run` contract layer gains a deployment readiness probe — a lightweight reachability check against baseUrl before execution; unreachable marks "deployment not ready" as a report-missing skip (never misreports case failures), `--strict-deploy` strict mode fails outright
- Two fixes found by end-to-end smoke: cross-dir `gen --project-dir` context update didn't lock the workspace and wrongly reported ".spectest not found" (updateContext gains a projectRoot param); `--strict-deploy` deployment-not-ready results (total=0 with only failures) were silently filtered by the display layer (panel gains a dedicated deploy-probe row and the pipeline honestly aborts)
- New 7 tests — handoff-reader spectestDir 3 cases + deployment status 3 cases (ready parse / not-ready null / header testEnv precedence) + writeRegistryEntry 2 cases (mapping write / idempotent overwrite) + deployment probe 2 cases (report-missing skip / strict fail) + mock sequence and local-server hit counts adapted for the probe; full suite 205 passed + 2 conditional skips

## 0.5.0 (2026-12-08)

- `gen` gains `--handoff <manifest>`: consumes the SpecCore `TEST_HANDOFF.md` produced at done closing (deterministic five-section parsing) — iteration / scope / specDir are authoritatively declared by the manifest (reference mode → SpecCore iteration dir; copy mode → copied deliverables dir); skeleton prebuild is scoped to the manifest (units outside are skipped); case execution status (TC-XXX check ✅/❌/⚠️) flows back into the relay prompt (failed tasks enter a "regression focus" section, unreviewed tasks a "review gap" section, regression cases tagged `regression`)
- `--handoff` gatekeeper (never-guess rule): non-empty pending_fixes, declared specs without TEST.md, or specs missing from the handoff dir — all three gap classes refuse generation (exit 1) with SpecCore-side fix guidance; never fabricate cases from empty specs
- `init` update check: prompts `npm update -g spectest-cli` when a newer version exists on npm (24h cache `.spectest/local/version-check.json`, silent on network failure) — aligned with speccore init
- ask orchestration intent `full-run`: "生成用例并跑完门禁" runs the whole chain in one sentence — routes to gen (with --handoff passthrough), and the relay prompt's "write-back & execute" section now lists `run --pipeline` / `gate` so the host AI continues to the gate verdict by default; unattended shape: first generation AI-orchestrated, case reuse purely CLI
- `init` gains Skill/command deployment (aligned with the SpecCore tech line): 17 `test-*` Skills deploy to `.agents/skills/` (universal dir, auto-read by Qoder & other IDEs) + 5 `/test-*` commands deploy to each tool's commands dir (qoder special case: `.agents/skills` + `.qoder/rules/spectest.md`, no `.qoder/commands`); new `--tools <comma-separated>` to pick tools (all 7 by default) and `--update` for incremental refresh (config untouched); build packages `.agents/skills` + `templates/slash-commands` into dist
- README quick start gains a "# 0. Upgrade" step + FAQ "How to upgrade SpecTest"; docs/quick-start.md install section gains an upgrade note
- README FAQ "Do I need to pick an AI tool?" rewritten (Skill/command deployment + `--tools`/`--update`); README quick start and docs/quick-start.md gain `--tools` guidance
- New handoff-reader parser tests (5 cases) + init upgrade-check semver comparison tests (7 cases: same-version silent / patch / minor / major / v-prefix / zero-padding / newer-local no false alarm) + Skill/command deployment tests (5 cases: full default / comma filter incl. trae-cn / qoder special case / idempotent / unknown tool safe); full suite 195 passed + 2 conditional skips
- Fix: relay write-back command now carries `--handoff` (copy-mode `--apply` re-points to the manifest-located specDir instead of the wrong spec dir); ask intent gains handoff phrasing (routes to `gen --handoff`) plus handoff/platform/unit param extraction, and the gen executor passes through `-t/--spec-dir/--handoff`; README/quick-start document the handoff flow (SpecCore done → `[SPECCORE_HANDOFF]` → `gen --handoff`)

## 0.3.3 (2026-10-08)

- Owner resolution gains a third fact source: the SpecCore unit-level declaration (`010-requirements/features/{unit}/_matrix.md` owners section, confirmed) — aligned with SpecCore v8.3.302 owner-first design; determined at gen time without waiting for taskify
- Resolution priority: 030-tasks task owner → unit-level declaration → STAFFING unique direction member (report-as-is never-guess rule unchanged)

## 0.3.2 (2026-10-08)

- New `export` command (alias ex): export case collections — multi-unit select / all / filter by owner, in md / yaml / json, landing in `.spectest/exports/`
- Suite-level owner design: `owner` field added to SUITE.yaml, aligned with the SpecCore staffing system (STAFFING.md platform direction + 030-tasks subtask owner); task assignment wins first, a unique direction member is the only determination, report gaps as-is never guess
- gen relay prompt injects the owner perspective; report gains an "owner distribution" section (suite count / case count / average pass rate grouped by owner)

## 0.3.1 (2026-10-08)

- New docs/workflow.md / workflow.en.md: the Testing Workflow Handbook — a full-depth walkthrough for testers (seven stages: init → gen relay → run three layers → env matrix → eight gate checks → bug loop → report/summary/trend), with a complete end-to-end example and FAQ
- README doc navigation and quick-start footers point to the new guide
- workflow handbook gains a "full testing landscape" section: six types × three layers × scenario forms × boundaries (smoke/regression/matrix/rerun/retry/visual/coverage — ten scenarios)
## 0.3.0 (2026-09-29)

### Visual regression & visual model review

- gen relay prompt gains a "visual regression requirements" section: frontend platforms (h5-mobile/admin-web/app/miniapp) must emit Playwright visual regression tests alongside UI cases (test names carry idempotent caseIds, pixel-level `toHaveScreenshot` assertions, baselines via `--update-snapshots`)
- New `visual-review` command (alias vr): visual model review — baseline confirmation / failure diff analysis / semantic assertions; verdicts PASS/FAIL/unknown; records land in the iteration layer at `matrix/visual/REVIEW-*.json`
- New config `visual` section (OpenAI-compatible protocol): `enabled` (off by default) / `baseUrl` / `apiKey` (`${VAR}` env placeholders, keys never on disk) / `model`
- Boundary philosophy: pixel comparison is Playwright's job (deterministic computation); "judging by eye" connects to an external vision model via the OpenAI-compatible protocol and honestly reports unavailability for manual confirmation — no built-in vision model

### Fixes

- Command name mismatch in the relay prompt and error messages (`spectest visual review` → `spectest visual-review`), unified with the actual CLI command name
## 0.2.1 (2026-09-29)

- Fix: `--version` and welcome banner hardcoded version drift (still showed 0.1.0 after bump); now read from package.json dynamically

## 0.2.0 (2026-09-29)

- Four contract-execution capabilities: `--priority` (high=P0 smoke), `--case` (case-level filter), `--retry` (retry on failure), `--env` comma-separated environment matrix (SIT/UAT comparison)
- Both run and contract-run support the new flags; env matrix is per-environment atomic
- New CI templates (templates/ci/: GitHub Actions + GitLab CI) with P0 smoke and gate feedback
- Doc fix: regress section in command-reference had contract-run's option table

## 0.1.0 (2026-09-29)

First officially documented release. Highlights:

### Global Case Library (GLOBAL/cases)

- Case assets moved to their sole home, the global layer `.spectest/GLOBAL/cases/`, reused across iterations; the iteration layer keeps only matrix execution facts
- **gen's three incremental states**: existing cases + unchanged spec → reuse without rebuild (global assets untouched); spec anchor changed → incremental top-up; new unit → full prebuild
- **`run` with no args = full regression**: advances the three-layer pipeline iteration by iteration (no longer falls back to the current iteration)
- **Legacy migration**: iteration-layer suites migrate idempotently to the global layer (move; on conflicts the old dir is backed up as `.legacy-*`)
- Archive snapshots bundle copies of the involved units' global cases (self-contained archives)

### Test Pipeline (run)

- `run` converged as the pipeline executor: three layers static verify → contract run → host framework, light first, stop on failure
- Anti-fake-green semantics: honestly non-zero exit when no host framework is connected
- Dual mode: fully automatic / `--interactive` per-layer confirmation; `--suite` passes through to layer 3

### ask — plain-language entry

- 20 intent-family dictionary (trigger +25 / pattern +35 / priority bonus, two-tier confidence at 70/45)
- High confidence runs directly; missing params print `[SPECTEST_NEEDS_INFO]` prompts; CLI_CMD mapping keeps marked commands reproducible by the host AI

### Documentation

- README rewritten in Chinese & English: tester-friendly (non-technical), 5-minute onboarding + plain-language concepts + FAQ
- docs/ in paired CN/EN: quick-start / overview / command-reference / workspace-organization
- AGENTS.md / ARCHITECTURE.md directory layout synced to the global-layer shape

### Quality

- 115 unit tests green; E2E covers the gen relay loop, incremental reuse, cross-iteration full regression, and legacy migration
