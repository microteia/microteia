# Microteia Console — changelog

> Technical history of the Console — the command that installs, upgrades and publishes Microteia in a
> Firebase project. Newest first, one entry per `CLI_VERSION`.
>
> The Console is versioned and distributed **separately** from the platform: `CLI_VERSION` does not
> follow the package's `version`, and a package states the oldest Console it can be installed by
> (`minimumCliVersion`). So the two histories are two files. The platform's is `KERNEL-VERSIONS.md`,
> beside this one.
>
> **This file travels with the Console**, and `microteia unpack` replaces the copy next to your
> `microteia.yaml` on every run. Do not edit that copy.
>
> Semver on the TOOL's side: major when a command changes contract, minor when it gains a capability,
> patch when what it writes changes without the package coming to depend on it.

<!-- Entries are written by `microteia release`, from the commits that touched the Console, in this format:

#### [9.9.9] — YYYY-MM-DD

- feat(command): what the command now does.
- fix(command): what was broken, and what it did to whoever hit it.
-->

#### [2.54.0] — 2026-12-26

- feat(agent): an extension can teach the AI agents of the organization how a routine is done — each folder under `skills/` next to `plugin.ts` (a SKILL.md and the text files it points to) is bundled by the build and served by the organization's MCP endpoint while the extension is active, listed only to the accesses holding every permission in `requiredPermissions`; the endpoint now also speaks MCP 2026-07-28 (`server/discover`, `skills/list`, `skills/get`), clients of 2025-03-26 see no change, and the `get_skill` tool serves the same text to clients that do not load skills; check refuses what an agent's client would drop in silence (name, paths, non-text files, a header two YAML readers could read differently) and a kernel range below 2.188.0; the extension card and the import dialog name the skills a package brings; contract 2.188.0, locale-pt-br 1.311.0 (#174)

#### [2.53.0] — 2026-12-17

- feat(app): the workspace can be installed on a phone from the browser, with no store — it now ships a web app manifest, so the installed app has a name, an icon and a start page and can receive notifications on an iPhone; name, color and icon come from the installation's brand, and deploy warns when the brand has no square PNG of at least 144 px; a phone is invited once to install, with a button where the browser offers one and the steps where it does not; nothing changes on a computer and nothing is cached offline (#155)

#### [2.52.0] — 2026-12-16

- feat(console): deploy and provision pace the functions by the project's Cloud Run CPU quota, instead of sending 20 at a time everywhere — below 100 vCPU the batch is measured in CPU (most triggers hold 0.17 vCPU, a callable holds 1) and the functions sent in any 15 minutes take at most half of the quota, 80% on a first install, leaving the rest to the application; after a refusal by the quota the next command waits 5, 10, then 15 minutes instead of repeating at once; the quota, the pace and the expected time are said at the start, about 130 minutes for a full deploy on 20 vCPU; --batch or --delay turns the pacing off, and a project with 100 vCPU or more, or whose quota cannot be read, deploys as before (#153)

#### [2.51.1] — 2026-12-16

- fix(console): the check at the end of deploy no longer calls every callable at once, which used up the Cloud Run CPU quota and left production refusing calls for minutes after a deploy that went well — who may call each one is now read from the Cloud Run Admin API, which starts no instance, and a single callable gets a real preflight as a sample for the address and the CORS header; a callable without public invocation is still granted when the organization policy allows, and one that does not exist is told apart from one that refuses; a policy that cannot be read is reported with the permission it takes, never answered by calling them all; provision uses the same check (#152)

#### [2.51.0] — 2026-12-14

- feat(console): `alerts.reads` e-mails the alert addresses when the project's Firestore databases read more documents in any 24 hours than the declared limit — `microteia deploy` creates one managed WARNING policy over `document/read_ops_count` summed across databases, updates it in place when the limit changes and removes only it when the key is cleared; there is no default, because a normal day differs per installation, and it needs `alerts.email`; the reads climb of #131 is what this would have caught within a day (#132)
- fix(console): a deploy no longer ends with functions missing on a project short of Cloud Run CPU — a function this run deploys that is FAILED with no Cloud Run service or Eventarc trigger behind it (what a create refused on the CPU quota leaves) is deleted before deploying and, when the "Changing from an HTTPS function to a background triggered function" refusal names it mid-run, deleted and deployed again at once; that refusal is otherwise terminal with the delete command instead of retried; a callable that refuses calls (403) gets the allUsers invoker grant Firebase only gives on create when the effective iam.allowedPolicyMemberDomains allows it, and is checked again; a callable Cloud Run could not start an instance for is reported as the exhausted CPU quota instead of "could not confirm"; deploy and provision share one callable report; the firebase child gets FUNCTIONS_DISCOVERY_TIMEOUT=60 unless set; connect and deploy read CpuAllocPerProjectRegion and warn below 100 vCPU with the exact request, and the cpu-quota prerequisite says the same (#140)
- fix(console): a provision or deploy that runs past an hour no longer fails its last Firestore, alerts and quota calls with 401 — the gcloud access token is reused for at most 45 minutes and then asked for again, and a 401 drops it and retries the request once with a fresh one; every Google call of the Console goes through one authorizedFetch, and no credential is stored (#142)
- fix(console): provision uses an installation's own extension source only when it covers every function the installed version claims — a local source that exports only some of them is another version, and the extension is held with the new pending reason `source-version-mismatch`, naming what the local source exports and what it lacks, instead of the package copy being dropped in silence and the rest reported as nowhere to be found; the index of an extension whose declaration did not resolve stays declared and is never offered to --prune, as its functions already were; and a claim problem repeated by every organization that installed the extension is listed once with the count (#141)
- perf(functions): a Cloud Function loads only what it runs — the PDF, Word, IMAP, e-mail parsing, SMTP and Web Push libraries load on first use instead of with every function that reaches the DI container, which takes a light handler from ~131 to ~85 MiB at load (and ~217 to ~170 MiB p99 on Cloud Run) and its load time from ~2.4 to ~0.8 s; and the installation's generated index.js, when Cloud Run sets FUNCTION_TARGET, loads only that function's kernel module (from a map pack reads out of functions/src/index.ts and refuses to ship incomplete) or only custom/, so a kernel trigger no longer carries the office's libraries nor an office function the kernel, while the deploy's discovery still loads everything (#140)
- fix(console): provision decides per installed copy instead of per extension, so organizations on different versions of one extension no longer block each other — a copy that claims a function with no source stays out on its own (its names unresolved, neither deployed nor pruned) while the other version's functions deploy, instead of the whole extension being refused until the last organization upgrades; refusals that are about the declaration (a name disputed by two extensions, a platform or shared name, a gate for another id, a held source) still refuse the extension, now by identity rather than by its id appearing in a message; a function claimed only by an older version that has a source is wanted instead of an orphan --prune would delete; every version gets its own pending reason, and deploy-failed is recorded only for a function that was queued; provision and the packaged-source approval warn when versions of one extension claim the same name, which runs one code for every organization; the authoring guide and create function teach that an incompatible change takes a new function name (#144)

#### [2.50.0] — 2026-12-12

- feat(workflows): the kernel emits operational signals an installation can alert on — a declared catalog (`OPERATIONAL_SIGNALS`) of stable ids written as one structured log line (`jsonPayload.microteiaSignal`, severity ERROR), starting with `workflow.clock.given-up` on every occurrence the clock gives up; the package manifest carries the ids as `signals`, derived by `pack` so the Console never knows them by heart (#137)
- feat(console): an installation e-mails its operator when the backend breaks — `alerts.email` in microteia.yaml makes `deploy` (component `alerts`) set up, in the project's Cloud Monitoring, one notification channel per address and two log-based policies: any operational signal the kernel emits (the clock giving up an occurrence, first) and any Cloud Function killed for exceeding its memory; resources carry `microteia-managed` so the office's own are never touched, re-running changes nothing, clearing the address removes only what Microteia created, a missing role or disabled API is a warning that names it and does not fail the deploy, and `microteia test-alerts` sends a test from the log to the e-mail (#137)
- feat(console): `alerts.budget` gives an installation a monthly budget that e-mails the alert addresses at 50 %, 90 % and 100 % of the project's spend — in the billing account's currency (no currency key that could only be wrong), scoped to this project, keeping the billing administrators' own e-mails; it is recognised by its name and project, fails on its own when the account lacks Billing Account Costs Manager without holding back the other alerts, and `backend.alerts` now records what was applied (`monitoring`, `budget`); `test-alerts` warns that a just-created policy takes minutes to start evaluating (#137)
- feat(workflows): an installation is alerted when the server clock stops completing its runs, or a whole round of it fails — the kernel declares the scheduled functions that must succeed within a window (`OPERATIONAL_HEARTBEATS`, the clock in 30 min), `pack` carries them as `manifest.heartbeats`, and `deploy` adds a policy that fires when the function's Cloud Run service answers fewer than one 2xx in that window (a threshold with missing data counted as failing, not an absence condition: Cloud Run keeps writing zero points for ~20 min after the last request); and a round that throws, which the tick swallowed and still answered 2xx, now emits the operational signal `workflow.clock.round-failed` (#137)

#### [2.49.2] — 2026-12-01

- fix(console): a deploy batch refused only to confirm a new retry policy is answered in two commands — the functions the refusal names, with --force, and the rest without it — instead of one function at a time (#83)
- fix(console): deploy records the kernel as deployed only when every function is running, and an unreadable function list is retried and said instead of silently refusing new retry triggers (#99)

#### [2.49.1] — 2026-11-27

- perf(deploy): deploy Cloud Functions in batches over a single build, instead of one firebase deploy per function (#42)

#### [2.49.0] — 2026-11-26

- feat(mail): several installations share one inbound mail domain — MAIL_INBOUND_SUFFIX routes forwarded e-mail straight to its installation, and the installation's .env explains each setting (#34)

#### [2.48.0] — 2026-11-23

- feat(release): versions are decided at release time from Conventional Commits (#25)

#### [2.47.1] — 2026-11-19

- docs(installation): `MICROTEIA.md` gains "The product identity" — each `brand:` field and where it shows, the image rules (relative paths beside `microteia.yaml`, the first PNG as home-screen and notification icon), translation through `login.extensions`, what stays the platform's, why it is not an extension, and that link previews are cached by the apps that show them.

#### [2.47.0] — 2026-11-19

- feat(deploy): `brand.js` assigns to `globalThis`, not `window`, so the notification service worker can import it, and carries `appIcon` — the first PNG of `brand.icon`/`brand.logo`, the icon of the app outside the page (home-screen shortcut and notifications). In the page `globalThis` is `window`, so older kernels read it unchanged.
- fix(pack): `carriesBrandStamp` ignores comment lines; the empty placeholder made the brand guard refuse every build.

#### [2.46.0] — 2026-11-19

- feat(deploy): `brand.url` in `microteia.yaml` — the public origin of an installation with its own domain. Link previews need the image at a full address; empty, the deploy uses `https://<project>.web.app`. Only an http(s) origin is accepted (a path would move the image away from where hosting serves it), and it is valid without `brand.name`.
- fix(deploy): the stamp makes `og:image`/`twitter:image` absolute even without a brand, and points `apple-touch-icon` to the first PNG of `brand.icon`/`brand.logo`.

#### [2.45.0] — 2026-11-18

- feat(yaml): `brand:` block in `microteia.yaml` — `name`, `tagline`, `description`, `logo`, `icon` and `accent`, images relative to the file. The YAML subset reader moved to `shared/yaml.ts`, shared with the repository's `vite.config.ts`.
- feat(deploy): stamps the installation identity in the same step as the Firebase config: `hosting/brand.js`, the images under `hosting/brand/` with a content hash in the name (the hosting caches images for a day), and the title, description, `og:*`/`twitter:*` tags and tab icon of `index.html` — always rewritten from the package's original, kept in `install/index.pristine.html`, so clearing the block brings the Microteia identity back. Checked before anything is written: a missing image, a wrong type, an image over 1 MB, an accent that is not `#rrggbb` or a block without `name` stop the deploy. Written even when empty, so a removed brand does not stay on the air.
- feat(pack): refuses a built frontend that carries an installation brand.

#### [2.44.0] — 2026-11-18

- feat(examples): the Console ships `report-view-example` as authoring source — a report whose tab is drawn by a code view (`reports[].view`), reading the run of the tab through `useReportFrame()` and composing `ReportChart` and `ReportTable`.

#### [2.43.6] — 2026-11-16

- fix(console/deploy): the first install is detected by `kernel.deployed === null` (`isFirstDeploy`), not by `kernel.version`. `unpack` writes `version` before the first deploy, so the check never held and the first deploy of every new installation ran without `--force`: no Artifact Registry cleanup policy was set up, and every trigger declaring `retry: true` was refused in non-interactive mode, leaving `runAggregateBackfill`, `runRecordSearchJob` and the other retrying triggers out of the project.
- fix(console/deploy, console/provision): "Functions successfully deployed but could not set up cleanup policy" is a success. The Firebase CLI exits non-zero after the function is up, and the Console counted it as a failure — retried it, failed it again the same way, and reported a deployed function as down. It is now one note at the end, naming the region and the `firebase functions:artifacts:setpolicy --location <region> --project <id> --force` command that settles it.

#### [2.43.5] — 2026-11-15

- docs(console/prerequisites): `mail-inbound` points to the forwarding guide at doc.microteia.com/forwarded-email and to the reference Cloudflare Email Worker in `integrations/cloudflare-email-worker`, and warns that Cloudflare runs a catch-all rule only on the zone's apex domain. It suggested `in.<your-domain>`, a subdomain, where the random mailbox addresses can never be routed; the request contract it spelled out now lives in the guide, next to the Worker that implements it.

#### [2.43.4] — 2026-11-14

- fix(console/provision): the installation-gate check reads an extension id passed through a `const` declared in the same file (`const PLUGIN_ID = '…'; forInstalledExtension(PLUGIN_ID, …)`), for `forInstalledExtension`, `forEachInstalledOffice`, `requireInstalledExtension` and the `forAnyInstalledExtension([...])` list. Only a string literal was read, so a correctly gated trigger was refused with "no installation gate" and its extension stayed "backend pending" (Pushes do Tribunal 2.0.0, `parsePushEmail`). An id that still cannot be read (imported from another file, a `let`, two `const`s with different values) is still refused, now with a message saying the gate is there and its id is unreadable.

#### [2.43.3] — 2026-11-14

- fix(console/provision): run `npm install` in `install/functions` before deploying any function, not only when an office function is queued. `unpack` keeps `functions/node_modules` as a cache, and `firebase` loads the whole `index.js` to analyse the codebase, so a kernel that gained a dependency (9.262.0: `imapflow`, `mailparser`) applied with `provision` alone failed every function with "Cannot find module". With dependencies up to date the install takes seconds.

#### [2.43.2] — 2026-11-14

- feat(kernel/manifest): optional prerequisite `mail-inbound` — how to put an inbound mail provider in front of a domain and set `MAIL_INBOUND_DOMAIN` / `MAIL_INBOUND_SECRET`, and the contract of the `mailInbound` endpoint (raw RFC 822 body, envelope recipient, timestamp and HMAC-SHA256 signature headers). Both parameters are optional; the parameter list check now expects them.

#### [2.43.1] — 2026-11-13

- feat(examples): the new first-party extension `com.microteia.assistant` (AI Assistant) travels to `extensions/examples/assistant/` as source, like every catalog extension — the first one whose `manifest.backend` declares a composite index.

#### [2.43.0] — 2026-11-10

- feat(plugin-init): with a terminal, asks the publisher and the prefix right after the namespace, each
  with a short explanation, and records them in the seed `package.json` under `microteia.publisher` and
  `microteia.prefix` — the keys `microteia-plugin create` reads. The publisher suggests the office name
  (`project.name` in `microteia.yaml`); the prefix suggests the one `create` would (the namespace's last
  segment when it fits, `com.acme` → `acme`); Enter accepts either. Until now both were asked by the first
  `create`, so a value that never changes was chosen by whoever ran the first extension — often an agent.
- feat(plugin-init): `--publisher <name>` and `--prefix <acme>` answer without a terminal; an invalid
  prefix is refused before anything is written. Without a terminal and without the flags, both are left
  out and `create` asks for them once, as before. `--force` reuses the three values already recorded.

#### [2.42.0] — 2026-11-08

- feat(kernel/manifest)!: the optional prerequisite `self-service-tenants` and the backend parameter
  `SELF_SERVICE_TENANTS` are gone. Whether a new account gets an organization of its own is now decided
  by SYSTEM in Access Management › Users (stored in `system/registration`), and takes effect without a
  deploy. A `SELF_SERVICE_TENANTS` line left in `.env.<projectId>` is ignored: an installation that had it
  set to `false` must tick "Block automatic organizations" there once, after upgrading the kernel to
  9.214.0.
- docs(installation): `MICROTEIA.md` no longer cites `SELF_SERVICE_TENANTS` as a platform setting.

#### [2.41.0] — 2026-11-07

- feat(cli/publish): after the catalog is written, the source repository (the one `gh repo view` names
  for the checkout) gets the same `kernel-<version>` tag on the commit recorded by `pack`, as a release
  with no assets whose notes point to the artifacts in the releases repository, marked latest only when
  the version is promoted. A failure to create it only warns.
- feat(cli/publish): the source commit must be on GitHub BEFORE anything is uploaded — otherwise publish
  refuses with "push it first", and nothing went out. Checked only at the end, it left the kernel live
  and the tag to be made by hand, and publishing again could not fix it because the catalog refuses a
  published version. A package with no usable commit (no `source`, or packed dirty) only warns.
- feat(cli/pack): records the source commit in the manifest, and warns up front when the tree is dirty
  or the commit has not been pushed (from the local remote refs, no network).

#### [2.40.1] — 2026-11-07

- chore(cli/pack, cli/pack-console): `LICENSE` (AGPL-3.0-or-later) and `NOTICE` (section 7 terms and the Microteia Extension Exception) now ship with every artifact the Console builds — at the root of the kernel tarball and in the published Console folder (both listed in `files`). The Console's `package.json` declares `AGPL-3.0-or-later` and the repository URL instead of `UNLICENSED`, and its README gains a License section pointing to the source code.

#### [2.40.0] — 2026-11-07

- feat(provision): writes `backend_state/applied` — the fingerprint each extension has live in the
  project, with its approval — so a copy installed later with the same fingerprint is released by the
  application without another run. Rewritten in full at the end of every run (empty included), from
  what that run stamped.
- feat(provision): copies whose fingerprint the project already has applied are stamped right after
  the survey, carrying the recorded approval, so they never depend on the project document again.
- feat(provision): before any deploy or `--prune`, the document is reduced to entries that stay true
  whatever happens — installed extensions, newest copy's fingerprint. If that write fails the command
  stops before changing the project: otherwise the document could keep announcing a function that
  `--prune` was about to delete.
- feat(firestore): `getDocument` reads one document over REST and returns `null` when it does not
  exist.

#### [2.39.0] — 2026-11-06

- feat(export-catalog): the snapshot is built by `buildInstalledCatalog` from the `@microteia/sdk`
  installed in `extensions/` (`loadCatalogWriter`, via `createRequire`), no longer by a copy inside the
  Console. The Console still reads Firestore over REST; the format now has one owner, the same kernel
  that reads it, and the same function the application uses for "Export catalog". The file gains
  `exportedBy: "console"`.
- feat(export-catalog): `extensions/` with an installed SDK is now required even with `--output`. An SDK
  from a kernel that predates the writer is refused, pointing to `microteia unpack --version latest`,
  instead of falling back to an unchecked copy. Without a role on the Firebase project, "Export catalog"
  on the Extensions screen of the application writes the same file.

#### [2.38.0] — 2026-11-05

- feat(provision): deploys the Cloud Functions source an extension ships in its package, after the project operator approves that exact SHA-256. The Console recomputes the hash over what it writes (mismatch or a path outside the folder is refused), shows the files, the npm dependencies and the kind of each function, and asks; outside a terminal it holds the extension and prints `microteia provision --approve <id>@<hash>`. Approved source goes to `.microteia/packaged-functions/` and is read like any extension source (gate, duplicate names, dependencies); the copy to read before approving goes to `.microteia/packaged-review/` and is never mounted. A source already in the installation or the kernel wins over the packaged one.
- feat(provision): approval belongs to the project — the hash approved on any active copy counts, and the stamp propagates it with the approver (`gcloud` account) to every copy with the same fingerprint. A held extension stays refused, so `--prune` keeps the previous version's functions running. With different versions across organizations, the newest one is deployed. `deploy` passes `--approve` through.

#### [2.37.0] — 2026-11-05

- feat(provision): records on each installed copy WHY an extension is still pending (`backendPending`), refused claims included — function source not found, claim refused (platform or shared name, misgated trigger), gate missing, deploy failed — with the functions involved, so the Extensions screen can say it. The stamp now writes `backendState` and clears `backendPending` in one PATCH, so the screen never shows an extension as running and as refused at once. A copy already stamped is left alone.

#### [2.36.1] — 2026-11-05

- fix(publish): resuming an interrupted kernel publish now takes the release out of draft (`gh release edit --draft=false`) before writing the catalog. `gh release create` with assets creates a draft, uploads, then publishes; a GitHub 502 in between left the draft, and the resume only re-uploaded the assets — so `kernel/index.json` promoted to `latest` a tarball that only the publisher could download. On a release already published the edit changes nothing.

#### [2.36.0] — 2026-11-05

- fix(environment): every command that acts on an installation (`readEnvironment`) refuses when the installation's `CONSOLE-VERSIONS.md` names a Console newer than the one running. An older Console rewrites `microteia.yaml` with only the sections it knows and replaces `CONSOLE-VERSIONS.md` and `MICROTEIA.md` with its own texts — nothing failed: a forgotten copy of Console 2.6.0, left in a folder of the installation, ran `unpack` there, the `login:` block disappeared and the Console history lost thirty versions without a word. No new field marks it, on purpose: an older Console would drop the field it does not know.
- feat(version): `microteia --version` still answers in that case, and says which Console last updated the installation.

#### [2.35.0] — 2026-11-02

- feat(publish): the releases repository README links to the official documentation (https://doc.microteia.com), and `publish` rewrites it whenever it differs from the current text — after the catalog, warning instead of failing. It was written only when seeding an empty repository, so the README of an existing one stayed frozen at the text of its first `publish` and no change to it ever arrived. `publish --dry-run` says when it would be rewritten.
- docs(pack-console): the npm README of the Console links to https://doc.microteia.com.

#### [2.34.0] — 2026-11-02

- fix(publish): `withEntry` promotes `channels.stable` to the HIGHER of the current and the new version. Publishing out of order — a fix on an older line, `9.180.1` after `9.191.0` — moved `latest` back, and every `unpack --version latest` received the older version. `publish` says whether the version became `latest` or only joined the list.
- fix(pack): `pack --output <dir>` warns that `publish` reads only `distributions/kernel/<version>/`; the package written elsewhere was simply not found.
- docs(installation): a platform setting (`SELF_SERVICE_TENANTS`, `AUDIT_ARCHIVE_BUCKET`) reaches the functions with `microteia deploy --only functions`, not `provision`, which only tracks settings declared by extensions and by the installation's `functions/`. The prerequisites and `MICROTEIA.md` §3 said `provision`, which changed nothing.

#### [2.33.0] — 2026-10-28

- feat(export-catalog): each screen now carries `keys` — every record key of the collection as `name`, `kind`, `fields`, `scope`, `normalize` and `sparse`, plus `ownerPluginId` when an extension declared it — and each field carries `unique: true` when it is set. The conflict `message` and the deprecated `status` stay out: they do not change which reservation a record gets. Without this, the artifact plan proposed as new, on every run, a key the office declared in the Form Design or a third-party extension installed. Always written, even empty; a snapshot taken by an older Console is read as "keys unknown", and the authoring tools say so.

#### [2.32.0] — 2026-10-27

- feat(export-catalog): each installed extension now carries `fieldPresets` — every `data.field.preset` it declares, as its key and the parts it has (`mask`, `format`, `validate`), never the templates, formatting ops or validation rules. The authoring tools check a field's `mask`, `rules.format.preset` and `rules.validate.check` against it, so a key the dependency does not declare (`cpf-cnpj` for the Brasil extension's `cpfCnpj`) is refused by `check` instead of installing a field that silently has no mask. Always written, even empty; a snapshot taken by an older Console is read as "presets unknown".

#### [2.31.1] — 2026-10-26

- docs(kernel/manifest): the optional prerequisite `portal-identity-signing` now names a third feature that signs with the functions' runtime account: a portal screen declaring `documentLinks` hands guests V4 signed URLs, and without `iam.serviceAccounts.signBlob` the guest cannot open its documents (the denial shows in the log of `getPortalDocumentUrl`). `microteia grant-signing` grants the same permission for all three.

#### [2.31.0] — 2026-10-26

- feat(grant-signing): new command. Portal sign-in through an identity provider and member two-step verification open sessions with `createCustomToken`, which needs the functions' runtime account to sign (`iam.serviceAccounts.signBlob`). `microteia grant-signing` reads the account the functions actually run as (`gcloud functions describe secondFactor`; the default compute account only when that function is not deployed), checks whether `iamcredentials.googleapis.com` is enabled and whether the account holds `roles/iam.serviceAccountTokenCreator` on itself without a condition, prints the missing `gcloud` steps, asks before running them, and reads the state again afterwards. `--check` only reads; `--yes` skips the question; without a terminal and without `--yes` it refuses. A permission error names the roles needed and hands over the commands.
- feat(deploy): after the functions, a read-only check of session signing; when it is missing, a warning that points to `microteia grant-signing`. It never fails the deploy, and is skipped with a note when `gcloud` cannot answer.
- docs(installation): the command table of `MICROTEIA.md` lists `grant-signing`.

#### [2.30.3] — 2026-10-26

- docs(kernel/manifest): the optional prerequisite `portal-identity-signing` now covers member two-step verification too — both open sessions minted with `createCustomToken`, and both fail at sign-in with `iam.serviceAccounts.signBlob` denied when the runtime account cannot sign. New optional prerequisite `self-service-tenants`: `SELF_SERVICE_TENANTS=false` in `.env.<projectId>` plus `microteia provision` stops sign-up from opening an organization in a shared installation; only SYSTEM opens organizations afterwards, and SYSTEM accounts should be protected by a sign-in provider with its own second factor. The kernel's declared optional backend parameters are now `AUDIT_ARCHIVE_BUCKET` and `SELF_SERVICE_TENANTS`.

#### [2.30.2] — 2026-10-26

- docs(kernel/manifest): new optional manual prerequisite `audit-archive-bucket`. An organization that keeps its audit trail as evidence turns on the daily archive with hash chain, which needs a bucket of its own with locked retention (`--enable-per-object-retention --retention-period=…`, then `--lock-retention-period`), `roles/storage.admin` on that bucket for the functions' runtime account, and `AUDIT_ARCHIVE_BUCKET` in `.env.<projectId>` followed by `microteia provision`. The step states the threat model: what a locked bucket prevents, what the chain only detects, and what a project owner can still do.

#### [2.30.1] — 2026-10-26

- docs(kernel/manifest): new optional manual prerequisite `portal-identity-signing`. An organization that signs portal guests in through an OpenID Connect provider needs the functions' runtime service account to sign sessions (`createCustomToken` → `iam.serviceAccounts.signBlob`): the IAM Service Account Credentials API enabled and the Service Account Token Creator role granted to that account on itself. Without it the provider confirms the guest and `completePortalSignIn` still fails; the step names the two `gcloud` commands. E-mail-link sign-in does not need it.

#### [2.30.0] — 2026-10-23

- feat(export-catalog): each installed extension now carries `documentTemplates` — every `document.template` it declares as a contract (`key`, `source`, and each parameter's `key`, `type`, `required`, `list`, `entityType`), never the template text, labels or sample. The authoring tools check a `render-document` step of another extension against it, so a misspelled `param.<key>` or a `belongsTo` that is not a single-record parameter is refused by `check` instead of reaching the office as a blank field. Always written, even empty; a snapshot taken by an older Console is read as "templates unknown".

#### [2.29.1] — 2026-10-19

- feat(vendor): `portal-example` joins the examples that travel to `extensions/examples/` — two screens with `portal` declared, guest-created records and a `portalView` written against `@microteia/portal`.

#### [2.29.0] — 2026-10-15

- feat(export-catalog): each installed extension now carries `navGroups` — the sidebar groups it declares, by key, with the name resolved in every language the package ships and its order. The authoring tools list them in `microteia://nav-groups`, so an extension joins an existing group instead of drawing a second one with the same title. Always written, even empty; a snapshot taken by an older Console is read as "groups unknown".

#### [2.28.1] — 2026-10-14

- fix(console/deploy): a function whose source declares `retry: true` is no longer refused on its first deploy. Without a terminal the Firebase CLI does not ask "Would you like to proceed with deployment?" — it aborts with "Pass the --force option to deploy functions with a failure policy", so `runAggregateBackfill` and `runRecordKeyAdoption` never went up through `microteia deploy` or `provision`. That one function is now redeployed with `--force`, and only when the project is known to hold no copy of it in another region: the same flag would delete that copy without asking, which stays a `--prune` decision. When a copy stands or the project could not be listed, the refusal is terminal and the hint points to `microteia deploy --prune`.
- refactor(console/regionOrphans): `clearRegionOrphans` returns the names whose old-region copy is still standing (`null` when the project could not be listed) instead of a boolean.

#### [2.28.0] — 2026-10-13

- feat(examples): the Console ships `business-days` as authoring source — a collection the kernel reads without knowing its name (`time.business.calendar`), and a code view that edits data no field type describes.

#### [2.27.0] — 2026-10-13

- feat(examples): the Console ships `document-example` as authoring source — a `document.template` contribution (Markdown, with `{{#each}}`/`{{#if}}` and a child-record `dataset`) over two screens addressed by `sourceId`.

#### [2.26.1] — 2026-10-12

- fix(connect): the "enable the Firestore TTL policy on auditLogs.expiresAt" prerequisite is gone from `connect` and from `MICROTEIA.md`. The policy is declared — `"ttl": true` in a `fieldOverride` of `firestore.indexes.json` — and the `firebase deploy --only firestore:indexes` that `deploy` runs applies it; the step asked the organization to redo by hand what the deploy had already done. The same holds for every TTL the kernel declares (`workflow_trigger_marks.expiresAt` too).

#### [2.26.0] — 2026-10-09

- feat(plugin-init): the organization's namespace is required — `--namespace com.acme`, or asked for when there is a terminal — validated before anything is written, and recorded in the seed `package.json` under `microteia.namespace`. `--force` reuses the one already recorded. The SDK derives every extension id in the directory from it.

#### [2.25.0] — 2026-10-07

- feat(examples): the Console ships `record-tab-example` as authoring source — a tab inside another screen's record, as code and as Widget DSL, and a list locked to the open record.

#### [2.24.0] — 2026-10-07

- feat(export-catalog): each screen in `installed-catalog.json` now carries its `sourceId`. The snapshot only had the installed key, which may have been disambiguated on install, so an extension that adds a tab to another's record detail (`record:<sourceId>`) could not be checked against the installation. Older snapshots simply lack the field.

#### [2.23.0] — 2026-10-07

- fix(provision): `microteia provision` run on its own now probes the deployed stamps itself instead of concluding that nothing changed. It could only compare stamps with the map `deploy` hands it, and running alone — the path of anyone who has just swapped kernels with `unpack` — there was no map: `outdatedByStamp` drew no conclusion, the function stayed out of the queue, and the record said "applied" because it genuinely was running, from the previous package. An office upgraded this way kept serving an extension's old Cloud Function with nothing anywhere saying so; the symptom surfaced in the client, not in the Console. The queue is now everything the installed extensions claim, and `deployFunctionsThatChanged` — the same probe `deploy` uses — decides what actually goes up: one reference function per stamp, and the rest left alone when it comes back unchanged. What the probe skips counts as satisfied, or a complete installation would stay "pending" forever.

#### [2.22.1] — 2026-09-19

- fix(cli/publish): the release notes now carry every changelog entry since the last PUBLISHED version,
  not only the one being packaged. A version can be packaged and never published — the catalog is what
  says what went up, and the package being published contains all of them. Publishing 9.66.0 over a
  catalog whose newest entry was 9.64.0 created a release that carries 9.65.0 and did not quote a line
  of it, and a release is immutable: no later release goes back to tell what those versions changed.
  The cut now starts at `publishedBefore(index, version)`, so it happens after the catalog is read
  rather than while the package is; the first publish, which has no interval, still cuts its own entry
  alone. The command prints which versions the notes carry, in the dry run too.

#### [2.22.0] — 2026-09-10

- feat(deploy): the reachability check now covers HTTP endpoints, not only callables.
  `callableFunctionNames` matches `onRequest` as well, because the list means "what the outside world
  calls" and an HTTP endpoint depends on public invocation even more than a callable does — a blocked
  invoker grant answers 403 with no CORS header, and the client reports a connection error. Without
  this, the platform's first `onRequest` would have gone up unverified.
- fix(deploy): the `functions-invoker` prerequisite no longer promises that every reachable function
  rejects a caller with no signed-in user. That is true of a callable and false of an endpoint that
  authenticates by token, and the sentence was about to be read by whoever installs the agent access.

#### [2.21.0] — 2026-09-09

- fix(cli/pack): reading-only examples are left out of the first-party backend accounting.
  `extension-templates/` holds two kinds of package with the same shape and different owners — the
  first-party extensions, whose Cloud Functions this kernel compiles and deploys, and the examples,
  whose backend belongs to whoever installs them. The pack derives its baseline as
  `all functions − claimed`, so the first example to teach Cloud Functions would have aborted every
  publish by claiming a name that is not here, and a name that WAS here would have been taken out of
  the kernel baseline by a mere template. `firstPartyTemplates` is now the single door onto that
  directory, and `READING_ONLY_EXAMPLES` is derived from where an example's source lives rather than
  kept as a second list.
- feat(cli/vendor): `stageExamples` carries `functions/` and `scripts/` beside `views/`, and an
  example whose source is a DIRECTORY takes `plugin.ts` as its entry. Without both, an example could
  not teach a Cloud Function or a sandbox script — the two files simply would not travel.
- fix(cli/vendor): `rewriteImports` sends the node-only modules to `@microteia/sdk/node` instead of to
  the isomorphic barrel, which is where `transpileScriptSource` deliberately is not. The symptom
  would have been in the office of whoever installed, not here.
- fix(cli/vendor): the `MICROTEIA.md` it writes derives its build command from the examples actually
  present. It named `examples/pessoa`, which left the repository with the office extensions — a
  generated document telling the reader to compile something that is not there.

#### [2.20.0] — 2026-09-01

- feat(cli/export-catalog): the snapshot carries what each installed extension declares in `manifest.exports` — the artifacts another extension may reference as `<extension-id>/<source-id>`. Whoever authors outside the office knew an extension was installed and had no way to learn the name of anything inside it, so the reference could be written by hand and never discovered. Each entry carries the id, the artifact's name, and its `kind`, which is the part that decides where the reference fits: a script goes in `scriptId`, an automation in `targetWorkflowId`. What the artifact DOES still never travels — the steps and the code are behaviour, and the snapshot is shape.
- feat(cli/export-catalog): a declared export that matches no artifact in the package travels as `unknown` rather than being dropped. The install gate checks the LIST, so a reference to it would be accepted there and fail only on the step's first run; saying it is better than hiding it.
- feat(cli/export-catalog): `exports` is written for every extension, empty list included. A present-and-empty list is the answer "this extension exports nothing"; an absent key is the silence of a Console older than the field, and the kernel tells the two apart instead of reading absence as a claim.

#### [2.19.0] — 2026-08-28

- fix(cli/deploy): the installation gate is charged against the functions that are GOING UP, not against every source found on disk. It lived in `functionProblems` — the door that answers "can this set be assembled?" — and that door reads every `extensions/<x>/functions/` directory that exists, including one left behind by an extension that was uninstalled and removed. The result was `microteia deploy` refusing in full — hosting, rules and indexes with it — over a callable no command would have deployed. `gateProblems` now carries the function's name, and `gateProblemsFor` filters by what is being deployed.
- fix(cli/provision): a gated function that fails the check leaves the deploy queue instead of taking the command down with it. Everything else provisions, `--prune` still removes the orphan, and the command ends in an error naming the function that was held back.
- feat(cli/provision): orphan functions are found in the PROJECT, not only in the record. `backend.functions` in `microteia.yaml` was the single source of truth about what had been deployed, and it is a truth that gets lost — a redone `init`, a restored backup, a Console older than the field. Lost it, and the Cloud Function of an extension nobody has stayed in the air with no command mentioning it. `straysInProject` crosses `firebase functions:list` with what the installation can justify; only a name this installation knows how to produce can become an orphan, and what it does not know is reported and never touched.
- feat(cli/provision): an orphan found that way enters the record when it is not removed, so it stays known from the next run on even if its source leaves the disk.
- fix(cli/provision): `functions:list` is asked on every run. It was skipped when there was nothing applied to check — the exact case that needed it, since an installation with no extensions left is where the departed extension's function sits. When the listing cannot be read, the command says so instead of letting silence read as "nothing left over".

#### [2.18.0] — 2026-08-28

- feat(console/functionGate): an extension's callable without `requireInstalledExtension` is refused, and a guard naming another extension's id is rejected the way a misgated trigger is. The refusal exists because the deploy makes every callable publicly invocable — this Console's own `callableAccess.ts` is there to confirm that grant went through — so the callable answers any signed-in user of the project, from any organization, whether or not they installed the extension, with the organization arriving in the payload.
- feat(console/functionGate): the scope of this check is the FILE, like the per-office loop and unlike the trigger guard. The guard runs inside the handler because it needs the `request`, and the authoring guide asks authors to keep the handler thin with the decision in a file beside it — demanding the call inside the parentheses would refuse exactly the code the guide asks for.
- feat(console/functionGate): the SHARED callable is left out, and it is recorded rather than silently skipped: `requireInstalledExtension` takes one id and a shared function serves several. The "any of the ones I serve" guard exists for a trigger (`forAnyInstalledExtension`), not for a callable.

#### [2.17.0] — 2026-08-28

- feat(console/customFunctions): `microteia.serves` in `functions/package.json` — function name to the extension ids it serves. It closes the widest and quietest gap in the whole withdrawal mechanism. A function in `functions/` has no owner by construction (no extension may claim it), so it sat outside the mechanism ENTIRELY: never recorded as applied, never classified as an orphan, never reported, and out of `--prune`'s reach. It stayed deployed forever, put up by every deploy, with every extension it served long uninstalled — and the authoring guide was the thing telling authors to put shared functions there.
- feat(console/provision): a shared function that declares who it serves is deployed while ANY of them is installed anywhere in the project, and becomes an orphan when none is. The question is asked against every active installation and not against the claims: an extension with no `manifest.backend` never becomes a claim, and could well be one of the served ones — deciding from the claim list would delete the function of somebody who has it installed. The applied record keeps the declared list rather than electing one owner, because that is what explains, months later, why the function was there and why it stopped being.
- feat(console/deploy): a shared function that declares who it serves leaves the unconditional deploy list. Putting it up here anyway would have `--prune` delete it and the next deploy restore it, indefinitely — the same loop the claim refusal avoids. One with NO declaration goes up exactly as before: keeping that is what stops this version from taking a function out of an installation that already works.
- feat(console/functionGate): a declared shared trigger without a guard is refused, and so is a guard naming an extension the function does not declare serving. The two lists answer the same question — `serves` decides the withdrawal, the guard decides the execution — and one of them being wrong makes the function act where it can no longer be withdrawn. Guarding by one of the declared extensions is accepted: the list is the ceiling, not the floor. A shared function with no `serves` is not asked for a guard, because without ids there would be no guard to ask for.
- feat(console/provision): shared functions with no `serves` are listed on every run. They keep working as before and nothing withdraws them — what changes is that they stop being invisible, which was the defect: whoever inherited an installation had no way to know those functions were outside the mechanism, and the only way to find out was a trigger firing years after the last extension that used it had gone.
- fix(console/provision): a parameter declared in `functions/` now marks the served shared functions as stale. They used to go up on every deploy, which masked the question; moving them to provisioning would have left one running with the old value, which is the defect that mechanism exists to close. The granularity is the directory, not the function, because `functions/` declares its `defineString` calls in one set without saying which function reads which.

#### [2.16.0] — 2026-08-28

- feat(console/functionGate): an extension's function whose event carries no `{tenantId}` — `onSchedule`, `onMessagePublished`, `onRequest`, the Storage object triggers, the login-blocking ones — is refused unless it loops with `forEachInstalledOffice`. The refusal only became honest once there was an answer to point at: before it, both of the author's options were wrong, and the worse one passed every check. A loop naming another extension's id is rejected the same way a misgated trigger is, and the report names WHICH guard got the wrong id, because the fix is in one string and the author should not have to guess which.
- feat(console/functionGate): the scope of this check is the FILE, not the call's parentheses. A document trigger's guard wraps that handler, so it has to be there; the loop runs inside the handler and may sit a couple of calls deeper, in a helper the author wrote. Demanding it in the parentheses would refuse correct code, and the price is stated: two scheduled functions in one file, one looping and one not, both pass.
- feat(console/functionGate): the list of constructors is explicit rather than "everything that is not a document trigger". RTDB is deliberately left out — its path HAS parameters, so a `{tenantId}` there is possible, and the platform uses no RTDB anywhere. What is not known is not refused.

#### [2.15.0] — 2026-08-28

- feat(console/backendResidue): provisioning writes what it found back to the database, at `backend_state/current`. It is the one place in the system that can say "this Cloud Function has no owner any more" — the answer needs a scan of every office in the project compared against the applied record — and it said so in the terminal and kept the conclusion in `microteia.yaml`, a file on one operator's machine. The application never learned anything, so the whole mechanism depended on somebody remembering. This is not a new path: the Console already writes to the database over REST, which is how `backendState` is stamped.
- feat(console/backendResidue): the document is written on EVERY run, empty included. Writing only when there are orphans would leave the banner up after `--prune` had already dealt with them, and a banner that never goes away is one people learn to ignore — the empty list is what clears the previous one. The list is the one left AFTER pruning: what it deleted is gone, what it could not delete stays, which is the state of the project now rather than the state at the start of the run. `tenants` and `extensions` travel with it, because "nobody needs it any more" is a claim about every office in the project and whoever reads the banner deserves to check it instead of believing it.
- fix(console/provision): failing to record the leftovers does not fail the command. The functions and indexes were already applied; what was left to do was a REPORT, and refusing the whole run would send whoever installs to repeat a command that finished its work. The failure is said out loud, though — staying quiet would leave a silent screen looking like "there is no residue", which is the opposite claim.
- feat(console/firestoreRest): `asInteger`, `asArray`, `asMap` and `patchFields`. The mask lists every field written, deliberately: without it a PATCH behaves differently depending on whether the document exists, and what is wanted here is convergence — since all fields are written every time, the complete mask is also what erases what stopped being true.

#### [2.14.0] — 2026-08-28

- feat(console/provision): claiming a function that lives in `functions/` — the directory for a function SEVERAL extensions share — is refused. `baselineClaimProblems` already guarded the same defect against the platform's own functions, and the sentence is identical: the deploy puts it up regardless, so the claim changes nothing while the extension is installed, and the day it is uninstalled `--prune` deletes a function other extensions depended on. This case adds one turn of the screw — the next deploy puts it back, because the source is still sitting in `functions/` — so the symptom is an outage that closes by itself, repeating on every `provision --prune`, with nothing in the tree to suggest what happened. Rejecting the extension puts the name in `unresolved`, which is what keeps `--prune` off the shared function while the wrong declaration stands.

#### [2.13.0] — 2026-08-28

- feat(console/functionGate): an extension's Firestore trigger without `forInstalledExtension` is refused. The guard is the half of the withdrawal that acts at the moment somebody clicks Uninstall — `--prune` cannot reach the office that uninstalled while another still has the extension — and nothing cobbled it: `create function` wrote it into the scaffold, and no check in packing, deploying or provisioning ever read the source again. An ungated trigger went up and stayed up, and its symptom is not a failure: it is the code of an extension nobody has any more running over the data of offices that never asked for it, with no error anywhere.
- feat(console/provision): a guard that names ANOTHER extension's id rejects the extension that claims the function. It is what a copied function leaves behind, and its symptom is the opposite of the ungated one — the trigger deploys, fires on every write, and the handler never runs, because the gate asks about an extension nobody installed. Only provisioning can ask this: the claim comes from the office's database, and the deploy does not have it. The owner is rejected by identity and not by substring, because the message names two ids and matching on text would also reject the extension whose id was copied.
- feat(console/provision): an ungated trigger already deployed is REPORTED rather than refused. Refusing here would lock `--prune` — the one command that removes the orphan — behind a source it does not need to read. The refusal belongs where the source enters the package, and there it blocks nobody's way out.
- fix(console/functionGate): comments are stripped before the source is read, and strings are not. The scaffold's own JSDoc cites `forInstalledExtension` to explain it, so deleting the call and keeping the explanation would have passed the check — which is exactly what an author produces while editing generated code. A guard declared in an identifier beside the trigger is accepted, because that is correct code and a check that refuses correct code is the one that teaches the next person to switch it off.

#### [2.12.0] — 2026-08-27

- feat(pack): the packaged `functions/package.json` gains an `exports` map and `custom/tsconfig.json` a `paths` entry, which is what lets a Cloud Function written by the organization import `microteia-functions/office` — the platform surface that keeps an extension's trigger from running in organizations that do not have it. No new dependency, so the packaged lockfile stays valid.

#### [2.11.0] — 2026-08-27

- fix(provision): orphan Cloud Functions are reported even when no installed extension asks for a backend at all — the case that mattered most, and the only one the previous shortcut skipped.
- fix(provision --prune): a function claimed by an extension that is still installed, and one the platform deploys itself, are never deleted. Both were reachable before.
- feat(provision): the record of applied functions carries the plugin that owns each one, and the orphan report names it along with how many offices were read to reach the conclusion.

#### [2.10.0] — 2026-08-27

- feat(export-catalog): a new command writes what an office HAS — its screens with their fields, its
  lists of options, its tag lists and its installed extensions — into `extensions/installed-catalog.json`,
  for the authoring tools to read. The MCP server's catalog knew only the `plugin.ts` files in that
  directory plus the platform's own entities, so a screen built in the Form Design and an extension
  already installed were invisible to it, and the check that catches a field belonging to another
  entity could not fire against the entities that matter most. Closing it by giving the SDK a
  credential was the wrong trade: `microteia-plugin` is offline by design. The Console already holds
  the gcloud token, so the Console exports and the SDK only reads a file.
- feat(export-catalog): `--tenant` is required, and without it the command LISTS the offices in the
  project instead of guessing one. A Firebase project can hold several, and exporting the wrong one
  would put another office's vocabulary inside somebody's extension work.
- feat(export-catalog): the file is written beside `microteia.yaml`, in `extensions/` — never in
  `.microteia/`, which `unpack` deletes whole on every kernel change. A snapshot that disappears on
  upgrade is a snapshot nothing can depend on. `--output` overrides the path; without `extensions/`
  the command refuses and names `microteia plugin-init`.
- feat(export-catalog): it exports SHAPE, not content. Records, the values inside a list of options or
  a tag list, members, permissions, workflows, scripts, actions, secrets and settings never leave the
  office. A disabled screen is left out too: nothing draws it, and carrying it would assert that the
  entity exists.
- refactor(provision): reading what an office installed moved to `installedExtensions.ts`, and
  `provision` now goes through it. Two paths to the same document are two chances to disagree about
  what counts as installed.

#### [2.9.0] — 2026-08-26

- feat(deploy): `login.extensions` in `microteia.yaml` lists compiled extension packages that `deploy`
  stamps into `hosting/microteia-extensions.js`, loaded before the bundle like `firebase-config.js`.
  It is how a corporate SSO reaches the sign-in screen: that screen runs above the organization, so
  nothing an organization installed can reach it, and until now the only way in was a commit in the
  kernel.
- feat(deploy): the stamp is written on EVERY deploy, empty list included. Skipping the write would
  leave the previous deploy's stamp live, so removing a package from the list would not remove it from
  the screen.
- feat(deploy): a package that contributes to none of the points that work before sign-in is REFUSED,
  not stamped. It would load with no effect, and whoever stamped it would believe it was live. The list
  of those points comes from `preLoginPoints` in the installed package's manifest, never from a copy
  here: the Console is versioned separately, and a copy would silently describe another version's
  contract.
- feat(deploy): the stamp is capped — a warning past 256 KiB, a refusal past 1 MiB. The file blocks the
  page on every visit, including visits by people who never sign in.
- feat(deploy): a duplicated package id is refused. The Kernel would ignore the second one, so the file
  would say something the installation does not do. A missing path, broken JSON and a file that is not a
  package each name themselves.
- feat(deploy): a stamped package that ships views gets a warning saying its code does not run before
  sign-in — stamping is not trusting, and that is what allows stamping without a code review.

#### [2.8.0] — 2026-08-25

- feat(console/functionsUpToDate): new module. It reconstructs the skip that `firebase deploy` performs in bulk and that `--only functions:<name>` disables, WITHOUT reimplementing the hash: functions are grouped by the `firebase-functions-hash` label they carry, one member of each group is deployed, and the stamp it comes back with is the stamp of the current code. The probe being a MEMBER of its group is what makes the conclusion carry to the others — two functions with the same old stamp share source, environment and secret set, the three parcels of the hash. Absent, non-`ACTIVE`, unstamped or wrong-region always deploys: not knowing never becomes skipping.
- feat(console/deploy): asks the project once (`functions:list --json`) and feeds both decisions from that one answer — the region orphan check and the up-to-date check. Two questions could disagree, and then the decision depends on which answer the code happened to read.
- feat(console/provision): `outdatedByStamp` requeues an applied extension function that carries a stamp older than what this package builds, or that is missing from the project. The stamp comes from the probes the `deploy` step just ran — extension functions live in the same codebase, so it is their stamp too. Called on its own, provisioning decides as it always did: probing there would cost a deploy on every extension install to answer a question that is almost always "nothing".
- feat(console): `--all` on `deploy` and `provision` deploys every function without asking the project what it runs.
- fix(console/regionOrphans): `listDeployedFunctions` keeps `hash`, `state` and `platform` instead of discarding everything but id and region; `clearRegionOrphans` accepts an already-fetched listing.

#### [2.7.2] — 2026-08-25

- feat(vendor/exampleSources): stages `automation-example` alongside the others, so the workspace ships a complete automation to read. Every example that travelled carried `workflows: []`, and automation was the one mechanism an author had only prose for.

#### [2.7.1] — 2026-08-24

- fix(unpack): the default catalog URL is `https://microteia.github.io/releases/kernel/index.json`.
  `2.7.0` shipped pointing at a domain that was never registered, so `--version` on it fails with
  "Could not read the Microteia catalog" and only `--kernel <package>.tgz` works. The choice of host is
  not the point; where the INDEX lives is, because that one URL is the only address a Console knows by
  heart — every other URL is data inside the catalog. A `github.io` address is free, exists today, and
  is forward compatible: adding a custom domain to the Pages site later makes GitHub redirect the old
  address to it, and `fetch` follows redirects, so a Console installed now keeps working. Starting at a
  domain would have required owning it first and offered no way back.
- fix(publish): a repository with no commits at all is the FIRST publish, not a failure. The contents
  API answers `404 Not Found` when the file is missing and `404 This repository is empty` when there is
  no commit — and the second is the state of a releases repository just created, which is exactly when
  the first publish happens. Matching on the message refused it. A 404 now asks one more question, about
  the repository itself, which separates "the catalog is not there yet" (go on) from "the repository is
  not there" (stop) instead of guessing from prose.
- fix(publish): a releases repository with no commits is seeded before the release is created. GitHub
  refuses to create a release or a tag in an empty repository with `422 Repository is empty`, and it
  refuses it AFTER the package has been verified — the worst moment to find out. The first publish now
  writes the repository's `README.md`, which is a write the command was going to make three steps later
  anyway, and which the repository should carry regardless. It is written once and never overwritten:
  what promises to be current is the catalog.

#### [2.7.0] — 2026-08-24

- feat(unpack): `--version latest` and `--version <x.y.z>` take a platform version from the published
  catalog — read it, download it, verify its size and sha256, and cache it under `~/.microteia/cache`,
  outside the installation because `.microteia/` is deleted whole on every kernel swap. `--kernel
  <package>.tgz` is unchanged and is not legacy: while installing depends on a download, a machine with
  no access to the catalog cannot install anything, and the installation already depends on enough that
  is not ours. A cache entry whose digest does not match is deleted and fetched again, so there is no
  flag to bypass it — the person who would need one is the one who would not think to pass it.
- fix(unpack): the refusal by `minimumCliVersion` happens BEFORE the previous install is touched.
  Extracting and swapping were one step, and the swap came before the manifest was read: a package
  demanding a newer Console deleted the `install/` of the version that worked and only then refused,
  leaving the installation with no kernel at all — because of a check that exists precisely so that
  nothing would happen. It is now extract, verify, then commit, and a refusal removes the staging it
  opened.
- feat(publish): releases what `pack` and `pack-console` built — assets to a releases-only repository
  through `gh`, the Console to npm, and the catalog last. That order is the decision: a catalog pointing
  at a file that did not upload breaks every installation asking for `latest`, while a file the catalog
  does not yet mention breaks nothing. An interrupted publish is resumed rather than refused, since
  refusing would leave deleting the release by hand as the only way out. It does not build — `pack` is
  what runs the quality gate — it re-derives the tarball's sha256 instead of trusting the manifest
  beside it, and it refuses a version already in the catalog: a released version is never rewritten.
- feat(pack-console): the packed folder is publishable as `@microteia/console`, so an office installs
  the Console with `npm i -g @microteia/console` or runs it with `npx`. This closes a chicken-and-egg:
  while the Console itself had to be downloaded from somewhere, someone had to download the downloader,
  and the first step of installing was a folder received by e-mail and an `ln -s` written by hand. The
  registry already provides the versioned URL, the lockfile fingerprint, the CDN and `npm outdated` that
  a channel would have had to reimplement. `CONSOLE-VERSIONS.md` is in `files` for a reason that is not
  documentation: `unpack` reads it beside the running binary, and outside `files` it does not exist in a
  global install.
- feat(--version): says when a newer kernel is published, and the lookup is injected rather than called
  from the report. `--version` is the first command run when something is odd and the answer people paste
  into a request for help; it answers about the installation, so on a machine with no network it answers
  the same.
- feat(publish): `--otp <code>` reaches `npm publish`, and a refused publish prints what the registry
  requires. The registry accepts neither a plain `npm login` token nor an account without 2FA, so
  without a way through the command it was unusable: it called `npm publish`, got a 403, and the only
  way out was running `npm` by hand — which skips the changelog check this command exists to make. The
  note is printed on ANY failure and does not claim the cause: `npm`'s output goes straight to the
  terminal, so what reaches the catch is "Command failed (exit 1)" and nothing else. A first version
  looked for "2fa" in that text and never once printed.
- fix(connect): the last line printed `microteia deploy --kernel <pkg>.tgz`. That flag left `deploy` in
  `2.0.0`, so the line had been sending whoever just connected straight into a refusal — on the command
  right after the one that worked. It now prints `unpack --version latest` and `deploy`.

#### [2.6.0] — 2026-08-23

- feat(unpack): writes `KERNEL-VERSIONS.md` and `CONSOLE-VERSIONS.md` into the installation root, and
  replaces both on every run. The first is copied out of the unpacked package, the second comes from
  the Console binary that is running — each history written by the artifact it belongs to, which is
  the only way neither can describe a version that is not there.
- feat(pack-console): the packed folder carries `CONSOLE-VERSIONS.md`, and packaging refuses a
  `CLI_VERSION` this file has no entry for.
- docs(unpack): the generated `MICROTEIA.md` and the seeded `README.md` list both changelogs in the
  directory map, so the files are found without being looked for.
- docs(readme): the packed README no longer tells you to run `microteia deploy --kernel <pkg>.tgz`.
  That flag was removed in `2.0.0` — the package arrives through `unpack` — and the line had been
  sending whoever installed to a refusal ever since.

Entries before `2.6.0` are in the `CLI_VERSION` block of `cli/src/shared/paths.ts`, in the language of
the team that wrote them. They stay there; this file is where the history continues.
