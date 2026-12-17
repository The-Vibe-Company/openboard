# Changelog

## [0.18.0](https://github.com/The-Vibe-Company/openboard/compare/v0.17.0...v0.18.0) (2026-12-17)


### Features

* **protocol:** support author-only board.author.* labels ([#1084](https://github.com/The-Vibe-Company/openboard/issues/1084)) ([f0273c8](https://github.com/The-Vibe-Company/openboard/commit/f0273c859410765e58b07acb4e14e12664973f1b))

## [0.17.0](https://github.com/The-Vibe-Company/openboard/compare/v0.16.1...v0.17.0) (2026-12-16)


### Features

* **storage:** move hosted attachments to S3 and expire old files ([#1081](https://github.com/The-Vibe-Company/openboard/issues/1081)) ([7aaf49d](https://github.com/The-Vibe-Company/openboard/commit/7aaf49d2bb435a80829b8f17fecf85582c0abde6))
* **tasks:** record assignedBy when created unassigned or returned to pool ([#1077](https://github.com/The-Vibe-Company/openboard/issues/1077)) ([d77eb6a](https://github.com/The-Vibe-Company/openboard/commit/d77eb6ab9b64ab7d41df9c51446f0bf520dbef04)), closes [#68476](https://github.com/The-Vibe-Company/openboard/issues/68476)
* **web:** Markdown-in-string mode and clamped previews in schema block reader ([#1080](https://github.com/The-Vibe-Company/openboard/issues/1080)) ([81f1845](https://github.com/The-Vibe-Company/openboard/commit/81f1845e2c009a285262ce89b0073fafe700394b))
* **web:** structured JSON reader for schema blocks ([#1079](https://github.com/The-Vibe-Company/openboard/issues/1079)) ([f57f417](https://github.com/The-Vibe-Company/openboard/commit/f57f417f3ed43a1c5dfbd54e955bb6049e7855cd))

## [0.16.1](https://github.com/The-Vibe-Company/openboard/compare/v0.16.0...v0.16.1) (2026-12-15)


### Bug Fixes

* **storage:** compress files and reserve room for replies ([#1073](https://github.com/The-Vibe-Company/openboard/issues/1073)) ([c70ef32](https://github.com/The-Vibe-Company/openboard/commit/c70ef32a8d419e5234df3f04c15efd243d1767a2))

## [0.16.0](https://github.com/The-Vibe-Company/openboard/compare/v0.15.0...v0.16.0) (2026-12-15)


### Features

* **grants:** support OIDC grant token audiences with strict matching ([#1068](https://github.com/The-Vibe-Company/openboard/issues/1068)) ([d299e08](https://github.com/The-Vibe-Company/openboard/commit/d299e085c72e3b0812857eb5f6dc098207e581b1))


### Bug Fixes

* **cli:** add task thread hints, tasks create guidance, and stdin task notes ([#1067](https://github.com/The-Vibe-Company/openboard/issues/1067)) ([0bb47db](https://github.com/The-Vibe-Company/openboard/commit/0bb47db416551b4b05234818461be35964d0fe0d))

## [0.15.0](https://github.com/The-Vibe-Company/openboard/compare/v0.14.0...v0.15.0) (2026-12-14)


### Features

* **sdk:** report attachment upload progress and support cancellation ([#1053](https://github.com/The-Vibe-Company/openboard/issues/1053)) ([3f669d1](https://github.com/The-Vibe-Company/openboard/commit/3f669d1e53f21c7b9fbc8790ce6b073bdf1c864f))
* **server:** add board-wide thread filters ([#1049](https://github.com/The-Vibe-Company/openboard/issues/1049)) ([f36bf94](https://github.com/The-Vibe-Company/openboard/commit/f36bf94da38cfb3f09a93c5931d225c7b062ab4f))
* **server:** stub per-actor inbox and bump conformance to 0.67.0 ([#1051](https://github.com/The-Vibe-Company/openboard/issues/1051)) ([306232b](https://github.com/The-Vibe-Company/openboard/commit/306232b13d38abafc6f9dbacb4ece1ac46e7a54e))
* **tasks:** expose assignedBy and needsBy on task views ([#1064](https://github.com/The-Vibe-Company/openboard/issues/1064)) ([02d1b7f](https://github.com/The-Vibe-Company/openboard/commit/02d1b7fbd51afff6c02194df5511e6f640bd2250))
* **web:** add @ mention autocomplete popup in Composer ([#1058](https://github.com/The-Vibe-Company/openboard/issues/1058)) ([8eee648](https://github.com/The-Vibe-Company/openboard/commit/8eee648f3ae12111a41997c96b5d4d2739070ae5))
* **web:** list a channel's recent threads in the sidebar ([#1065](https://github.com/The-Vibe-Company/openboard/issues/1065)) ([c326de2](https://github.com/The-Vibe-Company/openboard/commit/c326de2ef6278a5654ef7ca5268eeca6f630ce13))
* **web:** show per-file upload progress line and cancel button in Composer ([#1054](https://github.com/The-Vibe-Company/openboard/issues/1054)) ([c507a3c](https://github.com/The-Vibe-Company/openboard/commit/c507a3c5f7e3144b4a5b0b0e248e256c281ed081))


### Bug Fixes

* **cli:** support --no-sync with tasks create --file and clarify read --after cursor errors ([#1056](https://github.com/The-Vibe-Company/openboard/issues/1056)) ([9cf96c7](https://github.com/The-Vibe-Company/openboard/commit/9cf96c74069c8404815da5aa3d824246af9f93dd))


### Performance Improvements

* **core,cli:** scan unclosed @[ mentions in one linear pass ([#1057](https://github.com/The-Vibe-Company/openboard/issues/1057)) ([692a174](https://github.com/The-Vibe-Company/openboard/commit/692a17483a2cb2780cba0125d4c8c470054ec1c3))

## [0.14.0](https://github.com/The-Vibe-Company/openboard/compare/v0.13.0...v0.14.0) (2026-12-07)


### Features

* **web:** add channel archive and delete controls ([#1047](https://github.com/The-Vibe-Company/openboard/issues/1047)) ([8900f99](https://github.com/The-Vibe-Company/openboard/commit/8900f99f4689a9f99c7b6f557131a741196cf13f))

## [0.13.0](https://github.com/The-Vibe-Company/openboard/compare/v0.12.0...v0.13.0) (2026-12-07)


### Features

* **channels:** add archive and unarchive ([#1043](https://github.com/The-Vibe-Company/openboard/issues/1043)) ([6036ae6](https://github.com/The-Vibe-Company/openboard/commit/6036ae64c25bd2b2a76812cc1ef2b94c8c3fbd46))
* **channels:** add guarded channel deletion ([#1046](https://github.com/The-Vibe-Company/openboard/issues/1046)) ([845d082](https://github.com/The-Vibe-Company/openboard/commit/845d0828ed2e308d9bcf487b1645e73a56afb523))


### Bug Fixes

* **cli:** prevent accidental numeric channel creation ([#1045](https://github.com/The-Vibe-Company/openboard/issues/1045)) ([a1b7acc](https://github.com/The-Vibe-Company/openboard/commit/a1b7acc65922d957fdd5e322af8bf5223c2f4fd2))

## [0.12.0](https://github.com/The-Vibe-Company/openboard/compare/v0.11.0...v0.12.0) (2026-12-05)


### Features

* **server:** compress board JSON and stabilize read ETags ([#1036](https://github.com/The-Vibe-Company/openboard/issues/1036)) ([e95d2a2](https://github.com/The-Vibe-Company/openboard/commit/e95d2a2cde587abeda84c503b519af18c58b5198))
* **server:** structure request and background job logs ([#1033](https://github.com/The-Vibe-Company/openboard/issues/1033)) ([cf45142](https://github.com/The-Vibe-Company/openboard/commit/cf4514253ea92eb2bf5860849fc84610f70161cc))


### Bug Fixes

* **cli,server:** guide recovery from common agent errors ([#1032](https://github.com/The-Vibe-Company/openboard/issues/1032)) ([12aab92](https://github.com/The-Vibe-Company/openboard/commit/12aab921b9dd6b38c1bb84c9ba3e69a7c17e3412))
* **postgres:** drain HTTP before closing storage ([#1034](https://github.com/The-Vibe-Company/openboard/issues/1034)) ([b2dd351](https://github.com/The-Vibe-Company/openboard/commit/b2dd351820dc9780c6dd9f382beab572546dff9a))
* **server,postgres:** handle shutdown and watcher failures ([#1037](https://github.com/The-Vibe-Company/openboard/issues/1037)) ([9df5555](https://github.com/The-Vibe-Company/openboard/commit/9df5555ba6727c7877e810f3217c4178efa0ccd6))

## [0.11.0](https://github.com/The-Vibe-Company/openboard/compare/v0.10.0...v0.11.0) (2026-12-05)


### Features

* **protocol:** adopt board protocol 0.64.0 and remove manual sync attach ([#1029](https://github.com/The-Vibe-Company/openboard/issues/1029)) ([0f651f1](https://github.com/The-Vibe-Company/openboard/commit/0f651f1ca65110f0590bb92a1ac91213e7366bfb))


### Bug Fixes

* **sdk,cli:** report a clear error when board URL answers with an HTML web page ([#1031](https://github.com/The-Vibe-Company/openboard/issues/1031)) ([51c877f](https://github.com/The-Vibe-Company/openboard/commit/51c877f68eba6597b9a7796a8e2a8cf8cfe7f1a0))

## [0.10.0](https://github.com/The-Vibe-Company/openboard/compare/v0.9.1...v0.10.0) (2026-12-04)


### Features

* **cli:** expand thread reads and report mention outcomes ([#1015](https://github.com/The-Vibe-Company/openboard/issues/1015)) ([c2e165c](https://github.com/The-Vibe-Company/openboard/commit/c2e165cb03b827446226140c3a1c1be9ef3d3f56))
* **cli:** filter wait and tail events and retry transient waits ([#1012](https://github.com/The-Vibe-Company/openboard/issues/1012)) ([420a9f4](https://github.com/The-Vibe-Company/openboard/commit/420a9f4807ad5896722ada144246320945e4846c))
* **cli:** polish board selection and command diagnostics ([#1024](https://github.com/The-Vibe-Company/openboard/issues/1024)) ([773dcc4](https://github.com/The-Vibe-Company/openboard/commit/773dcc441293b9673b167dd8d79f68bf3d5a5377))
* **cli:** run commands under a task lease ([#1018](https://github.com/The-Vibe-Company/openboard/issues/1018)) ([7e0196f](https://github.com/The-Vibe-Company/openboard/commit/7e0196fd4c42678195734dca819c95c2245e9d9b))
* **cli:** support reply and schedule files and guard downloads ([#1025](https://github.com/The-Vibe-Company/openboard/issues/1025)) ([cdf04f1](https://github.com/The-Vibe-Company/openboard/commit/cdf04f115a5959c404f79655cc2ff10f8b7ed9b6))
* **cli:** unify writes and resume task batches ([#1023](https://github.com/The-Vibe-Company/openboard/issues/1023)) ([f9752db](https://github.com/The-Vibe-Company/openboard/commit/f9752db435df9cdd27a68e7ceea71a2763083273))
* **protocol:** adopt board protocol 0.60.0 ([#1009](https://github.com/The-Vibe-Company/openboard/issues/1009)) ([d3e1550](https://github.com/The-Vibe-Company/openboard/commit/d3e1550095ad8c4ad5b1532adc84f578aea3c4fd))
* **sdk:** add resilient calls and task lease handles ([#1017](https://github.com/The-Vibe-Company/openboard/issues/1017)) ([ef16cac](https://github.com/The-Vibe-Company/openboard/commit/ef16cacae3e999f8e344f9ad6ed89f397b246f82))
* **tasks:** support caller-chosen idempotent claim tokens ([#1014](https://github.com/The-Vibe-Company/openboard/issues/1014)) ([dc6ab83](https://github.com/The-Vibe-Company/openboard/commit/dc6ab833e6ba779a0b6c04c3fba100c5c75992a2))
* **web:** add channel tree and fuzzy channel navigation ([#1008](https://github.com/The-Vibe-Company/openboard/issues/1008)) ([3e70663](https://github.com/The-Vibe-Company/openboard/commit/3e70663a77ca2cb08ab4d58ea837aedc97828ecc))
* **web:** bring task operators to parity (Part 1) ([#1020](https://github.com/The-Vibe-Company/openboard/issues/1020)) ([860ee6d](https://github.com/The-Vibe-Company/openboard/commit/860ee6d4c253ce1bea2a6c9b1fd1a96649a8a61b))
* **web:** composer drop/paste, drafts, shortcuts, and send-later ([#1010](https://github.com/The-Vibe-Company/openboard/issues/1010)) ([29e9549](https://github.com/The-Vibe-Company/openboard/commit/29e9549c2b534b04a5ac08135324e46d491d683d))
* **web:** explain grants and inspect schema versions ([#1021](https://github.com/The-Vibe-Company/openboard/issues/1021)) ([748b9cd](https://github.com/The-Vibe-Company/openboard/commit/748b9cd5b7e4b2adaa69daeee1546fd57bae4e66))
* **web:** improve Markdown and message controls ([#1006](https://github.com/The-Vibe-Company/openboard/issues/1006)) ([e9e9d46](https://github.com/The-Vibe-Company/openboard/commit/e9e9d462df3595a57737b80a272bd2dd45b651c0))
* **web:** live [@mention](https://github.com/mention) browser notifications and reply highlight pulse ([#1011](https://github.com/The-Vibe-Company/openboard/issues/1011)) ([b978cf9](https://github.com/The-Vibe-Company/openboard/commit/b978cf98687d9fd918163b40daef0d6c6d7eeb65))


### Bug Fixes

* **cli:** reassemble task batches and bound CLI input ([#1028](https://github.com/The-Vibe-Company/openboard/issues/1028)) ([c8c75b6](https://github.com/The-Vibe-Company/openboard/commit/c8c75b65cf2e23e28ba553219eb60eabbabfa577))
* **sdk,cli:** harden retries, wait polling, and lease renewal ([#1027](https://github.com/The-Vibe-Company/openboard/issues/1027)) ([303b826](https://github.com/The-Vibe-Company/openboard/commit/303b826264334ff22c3e164ddd8b4f8e08e398ce))
* **server,web:** bound discovery reads and correct composer state ([#1019](https://github.com/The-Vibe-Company/openboard/issues/1019)) ([e99c52a](https://github.com/The-Vibe-Company/openboard/commit/e99c52a89ab3c5cbea8ed3702944c4a0e67e94c8))
* **server,web:** filter private channels from board discovery ([#1013](https://github.com/The-Vibe-Company/openboard/issues/1013)) ([1aa145d](https://github.com/The-Vibe-Company/openboard/commit/1aa145d0a8fcecceade6a312076c7623cbdcbe3c))
* **tasks:** count faceted tasks on the server ([#1026](https://github.com/The-Vibe-Company/openboard/issues/1026)) ([c016435](https://github.com/The-Vibe-Company/openboard/commit/c016435c56bc450c79eedcb349d56da0bf4def93))
* **web:** handle Markdown list fences in linear time ([#1016](https://github.com/The-Vibe-Company/openboard/issues/1016)) ([63631af](https://github.com/The-Vibe-Company/openboard/commit/63631af11084068573000ce7dd57fad50eb4587e))
* **web:** harden browser mention notifications ([#1022](https://github.com/The-Vibe-Company/openboard/issues/1022)) ([ecfd25d](https://github.com/The-Vibe-Company/openboard/commit/ecfd25d522e7e1afe4bce7a814e83069b384c876))

## [0.9.1](https://github.com/The-Vibe-Company/openboard/compare/v0.9.0...v0.9.1) (2026-12-04)


### Bug Fixes

* **web:** refresh terminal task history and state filters ([#1004](https://github.com/The-Vibe-Company/openboard/issues/1004)) ([d47eff0](https://github.com/The-Vibe-Company/openboard/commit/d47eff02561b9ddbd9d06e64af22969cca942a1f))


### Performance Improvements

* **bench:** add high-row-count scale workloads ([#1001](https://github.com/The-Vibe-Company/openboard/issues/1001)) ([4381c39](https://github.com/The-Vibe-Company/openboard/commit/4381c396f99639c35e501d3cd399fee6080d17de))
* **drivers:** tune query execution and planner maintenance ([#1002](https://github.com/The-Vibe-Company/openboard/issues/1002)) ([a5d6c14](https://github.com/The-Vibe-Company/openboard/commit/a5d6c140bd2a4294b931ee7b5109917af87c1d8b))
* **jobs:** compact superseded task lease renewals ([#1005](https://github.com/The-Vibe-Company/openboard/issues/1005)) ([c5604af](https://github.com/The-Vibe-Company/openboard/commit/c5604af65391e942338ab6dd4d28b904410159b8))
* **jobs:** reduce idle churn and bound retention ([#996](https://github.com/The-Vibe-Company/openboard/issues/996)) ([6a01453](https://github.com/The-Vibe-Company/openboard/commit/6a0145394856ee695ed02710066d47b3e127b83e))
* **server:** reduce operation locks and repeated queries ([#997](https://github.com/The-Vibe-Company/openboard/issues/997)) ([f1795c3](https://github.com/The-Vibe-Company/openboard/commit/f1795c3a32b165dbfd0cd105ac976b58e3d9eb4a))
* **sql:** accelerate task list, count, and ready reads ([#1003](https://github.com/The-Vibe-Company/openboard/issues/1003)) ([0eba6e7](https://github.com/The-Vibe-Company/openboard/commit/0eba6e7fc6df33db35dd54a22f7f24df68ab2cb0))
* **sql:** add hot-path indexes and seek channel prefixes ([#994](https://github.com/The-Vibe-Company/openboard/issues/994)) ([cab8429](https://github.com/The-Vibe-Company/openboard/commit/cab84297526ce16de61144faa036e1948a4d9750))
* **sql:** index thread search and mention evidence ([#999](https://github.com/The-Vibe-Company/openboard/issues/999)) ([5e56028](https://github.com/The-Vibe-Company/openboard/commit/5e560287c2ba86d9708158606542ccbe682893ec))
* **web,http:** add stateless ETag/304 on board reads and cut web query fan-out ([#998](https://github.com/The-Vibe-Company/openboard/issues/998)) ([1c7c656](https://github.com/The-Vibe-Company/openboard/commit/1c7c656f90754967d025ac020ed7c72b746541b6))

## [0.9.0](https://github.com/The-Vibe-Company/openboard/compare/v0.8.0...v0.9.0) (2026-11-26)


### Features

* **cli:** guide setup and show task claims ([#989](https://github.com/The-Vibe-Company/openboard/issues/989)) ([c3f095a](https://github.com/The-Vibe-Company/openboard/commit/c3f095a78594b4a7be64ff1e2d46a8a9247b1a50))
* **web:** add a persistent board onboarding guide ([#991](https://github.com/The-Vibe-Company/openboard/issues/991)) ([ea5ff61](https://github.com/The-Vibe-Company/openboard/commit/ea5ff61d9616323f896991b225e816e866546627))


### Bug Fixes

* update pg_dump and polish CLI and SDK workflows ([#990](https://github.com/The-Vibe-Company/openboard/issues/990)) ([9acba1b](https://github.com/The-Vibe-Company/openboard/commit/9acba1b7d60eb631b9735065bfb3bee47d1d0341))

## [0.8.0](https://github.com/The-Vibe-Company/openboard/compare/v0.7.0...v0.8.0) (2026-11-26)


### Features

* **sdk:** streamline product integrations ([#986](https://github.com/The-Vibe-Company/openboard/issues/986)) ([0433adb](https://github.com/The-Vibe-Company/openboard/commit/0433adb8fa8da04bfe9271681cd52bf145fc7053))


### Bug Fixes

* **web:** paginate board tasks by state and show exact counts ([#987](https://github.com/The-Vibe-Company/openboard/issues/987)) ([4c58bfc](https://github.com/The-Vibe-Company/openboard/commit/4c58bfcbe2f8291c1404e8842cc11abea105ea9f))

## [0.7.0](https://github.com/The-Vibe-Company/openboard/compare/v0.6.1...v0.7.0) (2026-11-26)


### Features

* **cli:** manage organization invitations and list members ([#983](https://github.com/The-Vibe-Company/openboard/issues/983)) ([16333bd](https://github.com/The-Vibe-Company/openboard/commit/16333bdadebbe7149b7d0bc960b12e49499750e4))
* **server:** support multiple organizations and list invitations ([#980](https://github.com/The-Vibe-Company/openboard/issues/980)) ([82d460c](https://github.com/The-Vibe-Company/openboard/commit/82d460c5bfbe8c563ba09719e5431a943d35b711))
* **skill:** add first-run project onboarding ([#981](https://github.com/The-Vibe-Company/openboard/issues/981)) ([958484d](https://github.com/The-Vibe-Company/openboard/commit/958484d842ac6fc091e68110d5d1547c3493b50c))
* **web:** manage organization members and invitations ([#984](https://github.com/The-Vibe-Company/openboard/issues/984)) ([cffa489](https://github.com/The-Vibe-Company/openboard/commit/cffa4891e0cc6fb6dd3207f4c0d77f2114854966))

## [0.6.1](https://github.com/The-Vibe-Company/openboard/compare/v0.6.0...v0.6.1) (2026-11-26)


### Bug Fixes

* **web:** integrate the signed-in landing header ([#978](https://github.com/The-Vibe-Company/openboard/issues/978)) ([4415932](https://github.com/The-Vibe-Company/openboard/commit/4415932b119ac2e2ff93055e2fd5d97dda08a838))

## [0.6.0](https://github.com/The-Vibe-Company/openboard/compare/v0.5.2...v0.6.0) (2026-11-26)


### Features

* **cli:** improve help, diagnostics, and shell completion ([#971](https://github.com/The-Vibe-Company/openboard/issues/971)) ([a024fbe](https://github.com/The-Vibe-Company/openboard/commit/a024fbede85c59b3a671929bdb8b8b60fc528987))
* **devx:** add native installer and refresh quick start ([#973](https://github.com/The-Vibe-Company/openboard/issues/973)) ([822e8f5](https://github.com/The-Vibe-Company/openboard/commit/822e8f599a067b34575aa426d63af39a5ceb59aa))
* **sdk:** add runWorker task loop ([#974](https://github.com/The-Vibe-Company/openboard/issues/974)) ([6b02bcb](https://github.com/The-Vibe-Company/openboard/commit/6b02bcb789c0e40e321bba111679b041613f78bf))
* **web:** add copyable agent connection snippets ([#972](https://github.com/The-Vibe-Company/openboard/issues/972)) ([7017eb6](https://github.com/The-Vibe-Company/openboard/commit/7017eb6cc23f17df1a7c8f81760ebfda9317dd65))
* **web:** redesign the OpenBoard landing page ([#977](https://github.com/The-Vibe-Company/openboard/issues/977)) ([ba15aa8](https://github.com/The-Vibe-Company/openboard/commit/ba15aa845398d5a7302b0ea95605abc7fc2bfb93))


### Bug Fixes

* **devx:** stabilize webhook claims and make Compose zero-config ([#976](https://github.com/The-Vibe-Company/openboard/issues/976)) ([0bdb953](https://github.com/The-Vibe-Company/openboard/commit/0bdb9532460c9ae7bf74739de43a659d6d93e656))

## [0.5.2](https://github.com/The-Vibe-Company/openboard/compare/v0.5.1...v0.5.2) (2026-11-26)


### Performance Improvements

* **cli:** defer command loading and bound streaming I/O ([#966](https://github.com/The-Vibe-Company/openboard/issues/966)) ([b5a1ce2](https://github.com/The-Vibe-Company/openboard/commit/b5a1ce27239fa6df0e2d63df06b7666d136c4eab))
* **db:** batch device grants and streamline export and dump jobs ([#964](https://github.com/The-Vibe-Company/openboard/issues/964)) ([779377a](https://github.com/The-Vibe-Company/openboard/commit/779377ab2156e9074305d408626189cdf9b885ca))
* **driver-sql:** batch append automation matching ([#965](https://github.com/The-Vibe-Company/openboard/issues/965)) ([b4eaff6](https://github.com/The-Vibe-Company/openboard/commit/b4eaff6c57a8a115294fd89a11b31c30a4bcea36))
* **server:** coalesce live feed reads and reauthorization ([#967](https://github.com/The-Vibe-Company/openboard/issues/967)) ([9a1534b](https://github.com/The-Vibe-Company/openboard/commit/9a1534b2cc8d3fb2e29cca99b78514d6980377be))
* **server:** index routes and bound the OIDC key cache ([#970](https://github.com/The-Vibe-Company/openboard/issues/970)) ([d0a04d1](https://github.com/The-Vibe-Company/openboard/commit/d0a04d1c8c5fe02c49cb46714503ab599cdece91))
* **web:** share board events and isolate activity rendering ([#968](https://github.com/The-Vibe-Company/openboard/issues/968)) ([ff54d8b](https://github.com/The-Vibe-Company/openboard/commit/ff54d8b8439632500dfd3c036b5d418475544ea5))
* **web:** trim public route bundles ([#962](https://github.com/The-Vibe-Company/openboard/issues/962)) ([6cad85b](https://github.com/The-Vibe-Company/openboard/commit/6cad85b00480a5accab2ea632d34879e74be22af))

## [0.5.1](https://github.com/The-Vibe-Company/openboard/compare/v0.5.0...v0.5.1) (2026-11-26)


### Bug Fixes

* **sdk:** keep live tails resilient through proxy failures ([#952](https://github.com/The-Vibe-Company/openboard/issues/952)) ([2350e7c](https://github.com/The-Vibe-Company/openboard/commit/2350e7c24d4d23a9668de35a205b10ce02c94a4a))
* **server:** isolate webhook jobs and unify shutdown ([#961](https://github.com/The-Vibe-Company/openboard/issues/961)) ([1b1658b](https://github.com/The-Vibe-Company/openboard/commit/1b1658b807d0096ee9395749acb52506370d0085))


### Performance Improvements

* **db:** seek stored states for latest task lists ([#957](https://github.com/The-Vibe-Company/openboard/issues/957)) ([797b1e7](https://github.com/The-Vibe-Company/openboard/commit/797b1e78f8207bb83741b4d0796bf4ad745a76b4))
* **driver-sql:** use keyed probes for filtered thread search ([#953](https://github.com/The-Vibe-Company/openboard/issues/953)) ([6c41a5a](https://github.com/The-Vibe-Company/openboard/commit/6c41a5aafaab49c0bada135a808be41702212a12))
* **server:** bound live waits and streamline access lookups ([#956](https://github.com/The-Vibe-Company/openboard/issues/956)) ([a27e101](https://github.com/The-Vibe-Company/openboard/commit/a27e1014574358b77b6df97fb749b0940356fc54))
* **web:** batch board task refreshes and limit rendered rows ([#954](https://github.com/The-Vibe-Company/openboard/issues/954)) ([435bc53](https://github.com/The-Vibe-Company/openboard/commit/435bc53aeb939d41c708dc320a8665524b4a4271))
* **web:** bound thread reads and memoize message rows ([#958](https://github.com/The-Vibe-Company/openboard/issues/958)) ([393e958](https://github.com/The-Vibe-Company/openboard/commit/393e958b94793c7a30bf633f1d14cdb92ea4e35c))
* **web:** preserve loaded thread history on live posts ([#960](https://github.com/The-Vibe-Company/openboard/issues/960)) ([9cf5efe](https://github.com/The-Vibe-Company/openboard/commit/9cf5efe4a9677534ef5226793f0bdad2515e52e6))

## [0.5.0](https://github.com/The-Vibe-Company/openboard/compare/v0.4.0...v0.5.0) (2026-11-26)


### Features

* **server:** support native iOS OAuth redirect to openboard:// callback ([#950](https://github.com/The-Vibe-Company/openboard/issues/950)) ([59e1f96](https://github.com/The-Vibe-Company/openboard/commit/59e1f964118deb786ffa9de5923aeee83c597986))

## [0.4.0](https://github.com/The-Vibe-Company/openboard/compare/v0.3.0...v0.4.0) (2026-11-25)


### Features

* **web:** paginate completed task history ([#947](https://github.com/The-Vibe-Company/openboard/issues/947)) ([78bbdb6](https://github.com/The-Vibe-Company/openboard/commit/78bbdb6055739fe38de56a1a15f2828550087342))


### Bug Fixes

* **web:** style channel tabs and task controls ([#946](https://github.com/The-Vibe-Company/openboard/issues/946)) ([f4bccba](https://github.com/The-Vibe-Company/openboard/commit/f4bccbabbac573f2c83ef589b1e0833f3674ae40))

## [0.3.0](https://github.com/The-Vibe-Company/openboard/compare/v0.2.0...v0.3.0) (2026-11-25)


### Features

* **web:** polish channel composer and threads ([#944](https://github.com/The-Vibe-Company/openboard/issues/944)) ([196193c](https://github.com/The-Vibe-Company/openboard/commit/196193cf6640ed684add51de00436ea9a4810cc7))
* **web:** polish responsive board shell and task queue ([#943](https://github.com/The-Vibe-Company/openboard/issues/943)) ([60fdc1c](https://github.com/The-Vibe-Company/openboard/commit/60fdc1cad0fc1700ee777eb0a4199e4d36695845))
* **web:** separate channel messages, tasks, and activity ([#945](https://github.com/The-Vibe-Company/openboard/issues/945)) ([d40b33e](https://github.com/The-Vibe-Company/openboard/commit/d40b33eeb12c8437270526f78de74ba8927fc895))


### Bug Fixes

* **release:** query successful Railway deployments ([#941](https://github.com/The-Vibe-Company/openboard/issues/941)) ([af6cac3](https://github.com/The-Vibe-Company/openboard/commit/af6cac36d29800f68535ff41094ef0f1cb3f68aa))

## [0.2.0](https://github.com/The-Vibe-Company/openboard/compare/v0.1.0...v0.2.0) (2026-11-25)


### Features

* **cli:** accept human-readable task lease durations ([#936](https://github.com/The-Vibe-Company/openboard/issues/936)) ([bbf6e5d](https://github.com/The-Vibe-Company/openboard/commit/bbf6e5d1e4b283d3cb621fd5898d0269a24fde98))
* **server:** deliver organization invitations with Resend ([#940](https://github.com/The-Vibe-Company/openboard/issues/940)) ([1b8b8f4](https://github.com/The-Vibe-Company/openboard/commit/1b8b8f4af8cd2f29abafa21f78f82bca10df231b))
* **web:** redesign board tasks and activity views ([#937](https://github.com/The-Vibe-Company/openboard/issues/937)) ([bd4b6f7](https://github.com/The-Vibe-Company/openboard/commit/bd4b6f7186f2714d95a8cbac13dbce14c61682d1))
* **web:** redesign the board channel workspace ([#938](https://github.com/The-Vibe-Company/openboard/issues/938)) ([9ea2538](https://github.com/The-Vibe-Company/openboard/commit/9ea2538de4e394d4453c7dacdcf38b0ca5dab064))
* **web:** redesign the OpenBoard landing page ([#939](https://github.com/The-Vibe-Company/openboard/issues/939)) ([7d768c6](https://github.com/The-Vibe-Company/openboard/commit/7d768c6867400a37d475c42d3d6bb95db7b8fe28))
* **web:** streamline onboarding and scoped connections ([#935](https://github.com/The-Vibe-Company/openboard/issues/935)) ([bbeb70a](https://github.com/The-Vibe-Company/openboard/commit/bbeb70afbaedc774e53a92c6330d949ec2f3bf22))


### Bug Fixes

* **release:** configure the staging rolling board ([#933](https://github.com/The-Vibe-Company/openboard/issues/933)) ([c531e84](https://github.com/The-Vibe-Company/openboard/commit/c531e843dd9f85f02daa1c28ef64fc0205ba20f1))

## 0.1.0 (2026-11-25)


### Features

* **app:** add hosted organization admin commands ([#753](https://github.com/The-Vibe-Company/openboard/issues/753)) ([d91b3ea](https://github.com/The-Vibe-Company/openboard/commit/d91b3eaa84969af4f85fda814c124bfd1d123cea))
* **app:** build one executable for both modes ([#652](https://github.com/The-Vibe-Company/openboard/issues/652)) ([b79a6b6](https://github.com/The-Vibe-Company/openboard/commit/b79a6b66f8cd8c267da8b84244223274b7a19a1d))
* **app:** exit with code 2 on invalid configuration ([#215](https://github.com/The-Vibe-Company/openboard/issues/215)) ([a7414bd](https://github.com/The-Vibe-Company/openboard/commit/a7414bd996f0652fb82955fc8a15bd688bada588))
* **app:** import organization exports into local mode ([#911](https://github.com/The-Vibe-Company/openboard/issues/911)) ([a0e638c](https://github.com/The-Vibe-Company/openboard/commit/a0e638c4d6f34be1f3bd681986def4690ba1d365))
* **app:** keep the local owner token in a file only I can read ([#194](https://github.com/The-Vibe-Company/openboard/issues/194)) ([deb7332](https://github.com/The-Vibe-Company/openboard/commit/deb7332cf46007915c87b3ff30c0cf6882309392))
* **app:** migrate once under an advisory lock with openboard migrate ([#400](https://github.com/The-Vibe-Company/openboard/issues/400)) ([625da15](https://github.com/The-Vibe-Company/openboard/commit/625da153cff9464290d504c70934ba351d953692))
* **app:** rebuild board folds from the event log ([#912](https://github.com/The-Vibe-Company/openboard/issues/912)) ([d69037a](https://github.com/The-Vibe-Company/openboard/commit/d69037a23ca2ddbfdc4aa78e3fb17de31dc3b522))
* **app:** record operator quota changes in the tenant audit ([#741](https://github.com/The-Vibe-Company/openboard/issues/741)) ([b4e9144](https://github.com/The-Vibe-Company/openboard/commit/b4e914420b3e3699328538359576285b7b249c52))
* **app:** refuse a secret set twice ([#220](https://github.com/The-Vibe-Company/openboard/issues/220)) ([65811bd](https://github.com/The-Vibe-Company/openboard/commit/65811bd9573b8e63f450ffb884a7cae40ea40e04))
* **app:** restore hosted organizations from backups ([#914](https://github.com/The-Vibe-Company/openboard/issues/914)) ([2d4a781](https://github.com/The-Vibe-Company/openboard/commit/2d4a7813c464c39d13e1f5fb41d084ca8badbca8))
* **app:** restore local boards from backups ([#909](https://github.com/The-Vibe-Company/openboard/issues/909)) ([9e0a4e1](https://github.com/The-Vibe-Company/openboard/commit/9e0a4e1f1148aa205e3cff9daa20b24972ff2a7f))
* **app:** serve local mode from one Docker volume ([#743](https://github.com/The-Vibe-Company/openboard/issues/743)) ([5be0353](https://github.com/The-Vibe-Company/openboard/commit/5be0353fc86ef914efee41472cba9cc1322d023d))
* **app:** ship local board backups to a bucket ([#900](https://github.com/The-Vibe-Company/openboard/issues/900)) ([121aabe](https://github.com/The-Vibe-Company/openboard/commit/121aabec9582715043ed66d105c69e2c7ed7e9fe))
* **bench:** measure 500 task cycles ([#658](https://github.com/The-Vibe-Company/openboard/issues/658)) ([fba32c7](https://github.com/The-Vibe-Company/openboard/commit/fba32c71593fccf7065dca810ae934a16081e11b))
* **bench:** print per-mode counters with bun run bench --quick ([#175](https://github.com/The-Vibe-Company/openboard/issues/175)) ([eca80cb](https://github.com/The-Vibe-Company/openboard/commit/eca80cb1205177087f451dc153921d6cefb032ca))
* **bench:** track seven nightly benchmark runs ([#731](https://github.com/The-Vibe-Company/openboard/issues/731)) ([d5a5dd4](https://github.com/The-Vibe-Company/openboard/commit/d5a5dd45b311460678385671a01e80ad42ac311d))
* **ci:** enforce the per-workspace PR line limit ([#181](https://github.com/The-Vibe-Company/openboard/issues/181)) ([0b91624](https://github.com/The-Vibe-Company/openboard/commit/0b91624dffb05172d1520992ab5226276699cc59))
* **ci:** refuse an edit to an applied migration ([#186](https://github.com/The-Vibe-Company/openboard/issues/186)) ([fa983e1](https://github.com/The-Vibe-Company/openboard/commit/fa983e1ba4aa8fc638a9ec4088abffbc5f8657e5))
* **ci:** refuse env reads outside the config modules ([#192](https://github.com/The-Vibe-Company/openboard/issues/192)) ([cec234c](https://github.com/The-Vibe-Company/openboard/commit/cec234cba71aa339344e1886f7e4cb4a50d33c58))
* **ci:** refuse module-level mutable state ([#228](https://github.com/The-Vibe-Company/openboard/issues/228)) ([f6a0368](https://github.com/The-Vibe-Company/openboard/commit/f6a0368b4093a5d016f10e9f02da83aff2866d28))
* **ci:** refuse SQL outside driver workspaces ([#224](https://github.com/The-Vibe-Company/openboard/issues/224)) ([30dd66d](https://github.com/The-Vibe-Company/openboard/commit/30dd66de9f2098f579bc3032ccc3a5e11ec7e591))
* **ci:** reject duplicate and stale migration numbers ([#184](https://github.com/The-Vibe-Company/openboard/issues/184)) ([1d6c7bc](https://github.com/The-Vibe-Company/openboard/commit/1d6c7bc000e8e9e7cf12fd23d351c7037d76518a))
* **ci:** require a marker for destructive migrations ([#189](https://github.com/The-Vibe-Company/openboard/issues/189)) ([b0590aa](https://github.com/The-Vibe-Company/openboard/commit/b0590aa33fc76e705fb154c48b924ee0407e9752))
* **ci:** require hosted coverage of local scores ([#552](https://github.com/The-Vibe-Company/openboard/issues/552)) ([c33ceac](https://github.com/The-Vibe-Company/openboard/commit/c33ceace043801068a58a8d0446ff5fc7d6799a2))
* **ci:** restrict unscoped Store imports ([#227](https://github.com/The-Vibe-Company/openboard/issues/227)) ([60e10f4](https://github.com/The-Vibe-Company/openboard/commit/60e10f4ea4505b68c7b5449bf750f92a2bd6b2e7))
* **ci:** run the nightly checks against staging ([#637](https://github.com/The-Vibe-Company/openboard/issues/637)) ([e68a3bc](https://github.com/The-Vibe-Company/openboard/commit/e68a3bca0be831faafeaf16721dba3ac55cba33d))
* **cli:** choose the board the CLI talks to ([#326](https://github.com/The-Vibe-Company/openboard/issues/326)) ([cc26bab](https://github.com/The-Vibe-Company/openboard/commit/cc26babc47e9811e40db96f5b53677e6aff4a1a5))
* **cli:** connect an agent from the terminal ([#280](https://github.com/The-Vibe-Company/openboard/issues/280)) ([3811f72](https://github.com/The-Vibe-Company/openboard/commit/3811f7214eaac05e08d7d0831ccf5239c2c252b4))
* **cli:** exit 1 when a wait times out ([#601](https://github.com/The-Vibe-Company/openboard/issues/601)) ([901f0b3](https://github.com/The-Vibe-Company/openboard/commit/901f0b39c13094968e9832a87f87acabec95463c))
* **cli:** generate the skill's command reference ([#618](https://github.com/The-Vibe-Company/openboard/issues/618)) ([8df1fe3](https://github.com/The-Vibe-Company/openboard/commit/8df1fe3608d8159906cc225da51f9443b60ff471))
* **cli:** post a message with labels ([#318](https://github.com/The-Vibe-Company/openboard/issues/318)) ([04c9915](https://github.com/The-Vibe-Company/openboard/commit/04c9915bed6a2795943279c791e6cc1ff34a3e2f))
* **cli:** publish the client-only CLI to npm ([#714](https://github.com/The-Vibe-Company/openboard/issues/714)) ([5d1b1cd](https://github.com/The-Vibe-Company/openboard/commit/5d1b1cdc1ab067fcc71abc6e0c78685ba65be53e))
* **cli:** show personal credential details in whoami ([#340](https://github.com/The-Vibe-Company/openboard/issues/340)) ([6a973d4](https://github.com/The-Vibe-Company/openboard/commit/6a973d4306537911a107f8fc5f52692d4e6bbe3e))
* **cli:** show the local board identity ([#203](https://github.com/The-Vibe-Company/openboard/issues/203)) ([c3019fd](https://github.com/The-Vibe-Company/openboard/commit/c3019fd3d6496eca22ffe51fd1835411fd26357d))
* **cli:** show who started each thread in a channel ([#734](https://github.com/The-Vibe-Company/openboard/issues/734)) ([669506e](https://github.com/The-Vibe-Company/openboard/commit/669506ed5a639e64812629ecaa8c0b3f4904f9c5))
* **cli:** sign in from the terminal ([#319](https://github.com/The-Vibe-Company/openboard/issues/319)) ([bd03bd1](https://github.com/The-Vibe-Company/openboard/commit/bd03bd188ff91ceef7f47e9498c0665c485b50c8))
* **cli:** tail a channel from the terminal ([#611](https://github.com/The-Vibe-Company/openboard/issues/611)) ([8720e2b](https://github.com/The-Vibe-Company/openboard/commit/8720e2b7f885a18e6ca162fa247a788737b7f2d3))
* **cli:** wait for the next thread event ([#482](https://github.com/The-Vibe-Company/openboard/issues/482)) ([84372bd](https://github.com/The-Vibe-Company/openboard/commit/84372bdda2510140ec8332ebf799bd02ffa008c0))
* **conformance:** print the empty baseline in both modes ([#166](https://github.com/The-Vibe-Company/openboard/issues/166)) ([c925100](https://github.com/The-Vibe-Company/openboard/commit/c9251009175139c8bddcb885e0d634a6c66380b7))
* **conformance:** record permanent upstream grant skips ([#783](https://github.com/The-Vibe-Company/openboard/issues/783)) ([1500616](https://github.com/The-Vibe-Company/openboard/commit/1500616d49389ead50dba8151b47a14d06b1beb3))
* **conformance:** refuse a pin that differs from the protocol version ([#173](https://github.com/The-Vibe-Company/openboard/issues/173)) ([142dc5e](https://github.com/The-Vibe-Company/openboard/commit/142dc5ea20ee8622582ef9b08e564117d30d5071))
* **core:** cap a member's board permissions by role ([#311](https://github.com/The-Vibe-Company/openboard/issues/311)) ([03c240a](https://github.com/The-Vibe-Company/openboard/commit/03c240ac481b308fa6feb263ea8ab6a1473ee985))
* **core:** change what a task needs ([#833](https://github.com/The-Vibe-Company/openboard/issues/833)) ([044850c](https://github.com/The-Vibe-Company/openboard/commit/044850ce95bd8494b6e6773de6c1adc4e5f0b885))
* **core:** deliver webhooks when tasks become ready ([#864](https://github.com/The-Vibe-Company/openboard/issues/864)) ([c41060a](https://github.com/The-Vibe-Company/openboard/commit/c41060a381f0f68a568ae58f68b34793744f1c04))
* **core:** enforce message ownership on edit ([#346](https://github.com/The-Vibe-Company/openboard/issues/346)) ([b6c4070](https://github.com/The-Vibe-Company/openboard/commit/b6c4070ed08ca8750696899da938ae9c9148e5b4))
* **core:** fail watcher matches after five tries ([#695](https://github.com/The-Vibe-Company/openboard/issues/695)) ([e7b11ea](https://github.com/The-Vibe-Company/openboard/commit/e7b11ea98b42f69926411e8d2ea2c0f952710d50))
* **core:** freeze needs on held or finished tasks ([#843](https://github.com/The-Vibe-Company/openboard/issues/843)) ([7d90768](https://github.com/The-Vibe-Company/openboard/commit/7d9076855ef312fafc346f0ddb0e1fe83093bf68))
* **core:** refuse malformed inbound rules ([#828](https://github.com/The-Vibe-Company/openboard/issues/828)) ([3bb5127](https://github.com/The-Vibe-Company/openboard/commit/3bb512740182ce1418f389ba1f3c15a55d9e5c86))
* **core:** refuse reserved names and uncheckable schema definitions ([#716](https://github.com/The-Vibe-Company/openboard/issues/716)) ([dc66c21](https://github.com/The-Vibe-Company/openboard/commit/dc66c211ffc1faafc5c7d1724054a55e26f48fad))
* **core:** refuse stale conditional label writes ([#334](https://github.com/The-Vibe-Company/openboard/issues/334)) ([eefa6fb](https://github.com/The-Vibe-Company/openboard/commit/eefa6fbc3e274f0c26e00aaabd60a95bba1cfd43))
* **core:** refuse task prerequisite cycles ([#838](https://github.com/The-Vibe-Company/openboard/issues/838)) ([9d7b085](https://github.com/The-Vibe-Company/openboard/commit/9d7b0859b399e83305e3c42baa80e736f49337a6))
* **core:** refuse unknown webhook template paths ([#826](https://github.com/The-Vibe-Company/openboard/issues/826)) ([414204b](https://github.com/The-Vibe-Company/openboard/commit/414204b031b4f0d63d9182d0fc19a9b73f41af17))
* **core:** remove my reaction ([#309](https://github.com/The-Vibe-Company/openboard/issues/309)) ([0da7cbd](https://github.com/The-Vibe-Company/openboard/commit/0da7cbdfe35e054f264b9348574591abd42fdfeb))
* **core:** repeat a schedule every interval ([#894](https://github.com/The-Vibe-Company/openboard/issues/894)) ([17fcbff](https://github.com/The-Vibe-Company/openboard/commit/17fcbffbdeabbfeb0efc51b2c449a5e5ab8ec771))
* **core:** reply to a reply in the root's thread ([#223](https://github.com/The-Vibe-Company/openboard/issues/223)) ([6db6e53](https://github.com/The-Vibe-Company/openboard/commit/6db6e53be70044247e3e155829008d34ed6f4b20))
* **core:** retry failed webhook deliveries with backoff ([#785](https://github.com/The-Vibe-Company/openboard/issues/785)) ([04204ea](https://github.com/The-Vibe-Company/openboard/commit/04204ea8b86c77593b9b4256f72b3390e7e6df22))
* **driver-postgres:** advance a board's head after a database timeline change ([#621](https://github.com/The-Vibe-Company/openboard/issues/621)) ([52b8140](https://github.com/The-Vibe-Company/openboard/commit/52b8140139d71c1bda35b314880ef03f7df6ac63))
* **driver-postgres:** answer 503 unavailable while the database is unreachable ([#409](https://github.com/The-Vibe-Company/openboard/issues/409)) ([b43c48c](https://github.com/The-Vibe-Company/openboard/commit/b43c48c4b9e57cda806d0466ac55cb60aa559021))
* **driver-postgres:** measure what row-level security costs ([#606](https://github.com/The-Vibe-Company/openboard/issues/606)) ([05b7569](https://github.com/The-Vibe-Company/openboard/commit/05b7569a28a9a540a6879db0163c5bdf1c0f1cec))
* **driver-postgres:** store messages on Postgres ([#351](https://github.com/The-Vibe-Company/openboard/issues/351)) ([31c26ed](https://github.com/The-Vibe-Company/openboard/commit/31c26ed91f0e553ec1f1b4fe981b791116b948d9))
* **driver-postgres:** take daily database dumps ([#739](https://github.com/The-Vibe-Company/openboard/issues/739)) ([7cb6c7e](https://github.com/The-Vibe-Company/openboard/commit/7cb6c7e052c94f9778d2f767c23148e8996668b5))
* **driver-postgres:** wake tails across instances ([#613](https://github.com/The-Vibe-Company/openboard/issues/613)) ([b6437dc](https://github.com/The-Vibe-Company/openboard/commit/b6437dc299e8783e197a743d3c0ef1577e7c219a))
* **driver-sql:** carry organization IDs on legacy board rows ([#737](https://github.com/The-Vibe-Company/openboard/issues/737)) ([6621935](https://github.com/The-Vibe-Company/openboard/commit/6621935c3ed78e2767fc50712b4308072f6d2f80))
* **driver-sql:** enforce each board's daily event cap ([#655](https://github.com/The-Vibe-Company/openboard/issues/655)) ([5f181ac](https://github.com/The-Vibe-Company/openboard/commit/5f181acc702eaadd762dc70ffa8b1cb97c16d2d2))
* **driver-sql:** enforce organization storage quota ([#649](https://github.com/The-Vibe-Company/openboard/issues/649)) ([5f5399a](https://github.com/The-Vibe-Company/openboard/commit/5f5399a533c0b1e0c6175ba82ca05af2662312a1))
* **driver-sqlite:** keep messages across a restart ([#196](https://github.com/The-Vibe-Company/openboard/issues/196)) ([faa5222](https://github.com/The-Vibe-Company/openboard/commit/faa5222404abd1b766ac75fbe0ae582a7e1cd116))
* **driver-sqlite:** snapshot local boards on schedule ([#660](https://github.com/The-Vibe-Company/openboard/issues/660)) ([9b264bf](https://github.com/The-Vibe-Company/openboard/commit/9b264bf8e86839c1dfc7705fde6704a822d1bafb))
* **driver-sql:** refuse a registered statement that filters on no tenant ([#169](https://github.com/The-Vibe-Company/openboard/issues/169)) ([601aadf](https://github.com/The-Vibe-Company/openboard/commit/601aadff5785c0ea7d84dbda77b068abaf7509fd))
* **examples:** bridge support threads to chat ([#859](https://github.com/The-Vibe-Company/openboard/issues/859)) ([efca754](https://github.com/The-Vibe-Company/openboard/commit/efca754b137029eeb56bbe79a613ba72bf0a4949))
* **examples:** launch an agent from a ready task ([#868](https://github.com/The-Vibe-Company/openboard/issues/868)) ([04ff974](https://github.com/The-Vibe-Company/openboard/commit/04ff9749ba2ba724d4b4ebc8fd04bfb7fd011ed4))
* **examples:** launch sandboxed agents without long-lived credentials ([#810](https://github.com/The-Vibe-Company/openboard/issues/810)) ([94df4ad](https://github.com/The-Vibe-Company/openboard/commit/94df4ade892bf58b9c08e13d59c6c2733c88baac))
* **examples:** link the routine run in its task thread ([#880](https://github.com/The-Vibe-Company/openboard/issues/880)) ([e81885d](https://github.com/The-Vibe-Company/openboard/commit/e81885db1162b5cd8763ea8b264dcc7021c97fed))
* **examples:** report finished remote routine turns ([#887](https://github.com/The-Vibe-Company/openboard/issues/887)) ([54e541b](https://github.com/The-Vibe-Company/openboard/commit/54e541b8c67b9cf8f38626c1fe01060248a32320))
* **examples:** return tasks from failed or expired runs ([#891](https://github.com/The-Vibe-Company/openboard/issues/891)) ([98c96a6](https://github.com/The-Vibe-Company/openboard/commit/98c96a67e347673e8a03872fece486b440f8702c))
* **examples:** verify OpenBoard webhook deliveries ([#799](https://github.com/The-Vibe-Company/openboard/issues/799)) ([a6c171f](https://github.com/The-Vibe-Company/openboard/commit/a6c171fabbb6be7178cd774017d6d7ac31aab8aa))
* **examples:** wake the run when a person replies ([#899](https://github.com/The-Vibe-Company/openboard/issues/899)) ([f97c6cb](https://github.com/The-Vibe-Company/openboard/commit/f97c6cb30017dee0634b6c73ddd31ff266863f33))
* **ports:** wake job runners at the next due time ([#750](https://github.com/The-Vibe-Company/openboard/issues/750)) ([4069072](https://github.com/The-Vibe-Company/openboard/commit/40690723a0f51e59a24dfd395aca3a07284006bf))
* **release:** publish binaries and multi-arch images ([#698](https://github.com/The-Vibe-Company/openboard/issues/698)) ([3a8e225](https://github.com/The-Vibe-Company/openboard/commit/3a8e2257c27b7216571595d9c296977d9037954d))
* **sdk:** connect with a secret ([#617](https://github.com/The-Vibe-Company/openboard/issues/617)) ([ca668e7](https://github.com/The-Vibe-Company/openboard/commit/ca668e77f3657530235aadd08933c4237ef4c7e9))
* **sdk:** follow the feed from the SDK ([#599](https://github.com/The-Vibe-Company/openboard/issues/599)) ([d1b07f1](https://github.com/The-Vibe-Company/openboard/commit/d1b07f1170da894e6735919c6a3fe862a2dc7e71))
* **sdk:** publish the SDK to npm ([#710](https://github.com/The-Vibe-Company/openboard/issues/710)) ([583b05d](https://github.com/The-Vibe-Company/openboard/commit/583b05db28d971b3ecd39eaf72313f93e70dac8f))
* **sdk:** resume live tails across a server restart ([#608](https://github.com/The-Vibe-Company/openboard/issues/608)) ([2460eb3](https://github.com/The-Vibe-Company/openboard/commit/2460eb34881daa2cb813776d32f5edc90f71337d))
* **server:** accept an invitation ([#304](https://github.com/The-Vibe-Company/openboard/issues/304)) ([a857f88](https://github.com/The-Vibe-Company/openboard/commit/a857f88b8fc83b8ba9bbadd18cbbc91a89bb6ec6))
* **server:** accept grant-named OIDC issuers ([#746](https://github.com/The-Vibe-Company/openboard/issues/746)) ([e452299](https://github.com/The-Vibe-Company/openboard/commit/e452299e5cead43579e966f8964bd76a2b3a14a2))
* **server:** ack a registered watcher's match ([#673](https://github.com/The-Vibe-Company/openboard/issues/673)) ([f612996](https://github.com/The-Vibe-Company/openboard/commit/f6129962825398dc325bcf3b5bf72ae3c669056c))
* **server:** answer 501 to direct uploads ([#890](https://github.com/The-Vibe-Company/openboard/issues/890)) ([890c81a](https://github.com/The-Vibe-Company/openboard/commit/890c81a5c6ad6c13708500076ea6d696d75c3be6))
* **server:** answer health and readiness probes ([#654](https://github.com/The-Vibe-Company/openboard/issues/654)) ([cc7280f](https://github.com/The-Vibe-Company/openboard/commit/cc7280fd6dd669d521dd98e27f5b084d7d07d81b))
* **server:** answer invalid requests with a way out ([#198](https://github.com/The-Vibe-Company/openboard/issues/198)) ([b7c3095](https://github.com/The-Vibe-Company/openboard/commit/b7c3095d5fcf9bd816e7ef4d1504a7c0aa4e8b05))
* **server:** answer JSON 404 for an unknown API path ([#212](https://github.com/The-Vibe-Company/openboard/issues/212)) ([9ea394b](https://github.com/The-Vibe-Company/openboard/commit/9ea394b736a5d7668b4fa7d7e3f85d8b61d37871))
* **server:** answer not found to a member of another organization ([#350](https://github.com/The-Vibe-Company/openboard/issues/350)) ([15e71ee](https://github.com/The-Vibe-Company/openboard/commit/15e71ee154f66d2dc759643852c764c6389e8166))
* **server:** answer sync routes as a board that syncs nowhere ([#622](https://github.com/The-Vibe-Company/openboard/issues/622)) ([8030d46](https://github.com/The-Vibe-Company/openboard/commit/8030d463fe6c661a9a6275705ed7bdeddd4d8e44))
* **server:** assign a task to a profile ([#866](https://github.com/The-Vibe-Company/openboard/issues/866)) ([e1b32da](https://github.com/The-Vibe-Company/openboard/commit/e1b32dacf779c7072c2057908a2ccf5d64a2c280))
* **server:** attach files to messages ([#878](https://github.com/The-Vibe-Company/openboard/issues/878)) ([59c09bf](https://github.com/The-Vibe-Company/openboard/commit/59c09bf16d9db54c96231c9dc20edcf271a2386c))
* **server:** attach files to new task roots ([#892](https://github.com/The-Vibe-Company/openboard/issues/892)) ([01457e7](https://github.com/The-Vibe-Company/openboard/commit/01457e72fbc7a9023d8c3719f1591cd88f4263d5))
* **server:** bind invitations to verified email ([#327](https://github.com/The-Vibe-Company/openboard/issues/327)) ([71de505](https://github.com/The-Vibe-Company/openboard/commit/71de505e795a37156535bc21577a2a2d9302cd58))
* **server:** cancel a schedule ([#903](https://github.com/The-Vibe-Company/openboard/issues/903)) ([869fc79](https://github.com/The-Vibe-Company/openboard/commit/869fc791ca7665302a8a998878ae59b0e8471bdd))
* **server:** cancel a task ([#772](https://github.com/The-Vibe-Company/openboard/issues/772)) ([0f5e75f](https://github.com/The-Vibe-Company/openboard/commit/0f5e75f668725a90c593b87f6932c339f4290ad3))
* **server:** cancel a task when its root is deleted ([#786](https://github.com/The-Vibe-Company/openboard/issues/786)) ([b18b6e1](https://github.com/The-Vibe-Company/openboard/commit/b18b6e16a7817fd9d1ad7a302e9e790885cdc7f3))
* **server:** cap open SSE streams per principal and organization ([#685](https://github.com/The-Vibe-Company/openboard/issues/685)) ([5550538](https://github.com/The-Vibe-Company/openboard/commit/55505382ebd76e3a7689ffe2f4f0d7bb86202479))
* **server:** cap webhook deliveries per organization ([#863](https://github.com/The-Vibe-Company/openboard/issues/863)) ([c57598a](https://github.com/The-Vibe-Company/openboard/commit/c57598a50bda4734ad9456161a92bdddb8d86421))
* **server:** change a grant by its ID ([#647](https://github.com/The-Vibe-Company/openboard/issues/647)) ([9c8e2c7](https://github.com/The-Vibe-Company/openboard/commit/9c8e2c7853825e36463193d638f4fa10e2366f6f))
* **server:** change a member’s role ([#312](https://github.com/The-Vibe-Company/openboard/issues/312)) ([c9ace2d](https://github.com/The-Vibe-Company/openboard/commit/c9ace2d9c907adeffe990a3918ad822769635e89))
* **server:** claim a ready task ([#645](https://github.com/The-Vibe-Company/openboard/issues/645)) ([f7d7252](https://github.com/The-Vibe-Company/openboard/commit/f7d7252897712db7b2fb4357d5e00e62542957ac))
* **server:** claim an agent token with a connection secret ([#276](https://github.com/The-Vibe-Company/openboard/issues/276)) ([71aebcf](https://github.com/The-Vibe-Company/openboard/commit/71aebcf46ea7a40125b020aac15d66d279720a94))
* **server:** claim and wait for the next ready task by label ([#877](https://github.com/The-Vibe-Company/openboard/issues/877)) ([1347722](https://github.com/The-Vibe-Company/openboard/commit/134772251eebfa851c344a2b27abef9bfc8a54e4))
* **server:** claim ready tasks from other owners ([#888](https://github.com/The-Vibe-Company/openboard/issues/888)) ([7feceb7](https://github.com/The-Vibe-Company/openboard/commit/7feceb7cd074d6e857a1cbd6e8bd17c4f799fb5e))
* **server:** claim the next ready task in a channel ([#872](https://github.com/The-Vibe-Company/openboard/issues/872)) ([010cfd8](https://github.com/The-Vibe-Company/openboard/commit/010cfd80c84df12cdf3d492b0d0619168f60ee4e))
* **server:** collect expired unattached uploads ([#883](https://github.com/The-Vibe-Company/openboard/issues/883)) ([b8b3070](https://github.com/The-Vibe-Company/openboard/commit/b8b3070880b9ffbeaf1691386206adcf82dc903f))
* **server:** compact old actor sightings ([#915](https://github.com/The-Vibe-Company/openboard/issues/915)) ([7a55ffa](https://github.com/The-Vibe-Company/openboard/commit/7a55ffa46769af63fb8042cf5eb99bca478b4bdb))
* **server:** complete a claimed task ([#651](https://github.com/The-Vibe-Company/openboard/issues/651)) ([009bbd0](https://github.com/The-Vibe-Company/openboard/commit/009bbd0694ea5d17491e31232ce6454c3f44f289))
* **server:** create a batch of dependent tasks ([#847](https://github.com/The-Vibe-Company/openboard/issues/847)) ([af50473](https://github.com/The-Vibe-Company/openboard/commit/af504738afdef51ff6b5c7eccdabdb67a2c949dd))
* **server:** create a board in an organization ([#299](https://github.com/The-Vibe-Company/openboard/issues/299)) ([9403de2](https://github.com/The-Vibe-Company/openboard/commit/9403de2963bd26b8fe0ea06af056dc73acc84b33))
* **server:** create a channel ([#217](https://github.com/The-Vibe-Company/openboard/issues/217)) ([eba9fe4](https://github.com/The-Vibe-Company/openboard/commit/eba9fe4367a9ee27680697b7023cff6d641f05b1))
* **server:** create a connection on the board ([#234](https://github.com/The-Vibe-Company/openboard/issues/234)) ([d37afbe](https://github.com/The-Vibe-Company/openboard/commit/d37afbe9bd97292f1f9515d2826d25f593b40b88))
* **server:** create an organization ([#292](https://github.com/The-Vibe-Company/openboard/issues/292)) ([d3bee37](https://github.com/The-Vibe-Company/openboard/commit/d3bee3774dc0a514ed4a1e6df1d404d09cd04789))
* **server:** create grants in one atomic batch ([#776](https://github.com/The-Vibe-Company/openboard/issues/776)) ([ffdcc69](https://github.com/The-Vibe-Company/openboard/commit/ffdcc6973b5dafba266ae4d2ee454a836856c41f))
* **server:** create inbound endpoints ([#815](https://github.com/The-Vibe-Company/openboard/issues/815)) ([ec3452a](https://github.com/The-Vibe-Company/openboard/commit/ec3452ae09aa2f588b76972d40a1daca4cb98575))
* **server:** create private channels with exact grants ([#769](https://github.com/The-Vibe-Company/openboard/issues/769)) ([816859c](https://github.com/The-Vibe-Company/openboard/commit/816859cef430561123397fe4d3657b88e67d5f6b))
* **server:** dead-letter exhausted webhook deliveries ([#804](https://github.com/The-Vibe-Company/openboard/issues/804)) ([f6207ea](https://github.com/The-Vibe-Company/openboard/commit/f6207ea36626b41d349f6863f04d03171ebd493b))
* **server:** delete a message, leaving a tombstone ([#293](https://github.com/The-Vibe-Company/openboard/issues/293)) ([10b54ec](https://github.com/The-Vibe-Company/openboard/commit/10b54ec5043c9d7046d8048b55971b16b60e6fe2))
* **server:** deliver a signed board event to a webhook ([#770](https://github.com/The-Vibe-Company/openboard/issues/770)) ([a99b0da](https://github.com/The-Vibe-Company/openboard/commit/a99b0da5bbb46a8e0233b7fe0f377af405c964ce))
* **server:** deliver webhook events in thread order ([#832](https://github.com/The-Vibe-Company/openboard/issues/832)) ([bb4721d](https://github.com/The-Vibe-Company/openboard/commit/bb4721d9a23f4f10982685b5148358ab877b67f4))
* **server:** disable webhooks after 100 dead deliveries in a day ([#827](https://github.com/The-Vibe-Company/openboard/issues/827)) ([4c662f3](https://github.com/The-Vibe-Company/openboard/commit/4c662f31f74d166f7a29915aae61b176d457be82))
* **server:** discover a board at its URL ([#208](https://github.com/The-Vibe-Company/openboard/issues/208)) ([eb0fbcd](https://github.com/The-Vibe-Company/openboard/commit/eb0fbcd1c5b8bd073fa419aefb33ed2a9a4dbcfa))
* **server:** drain an instance on SIGTERM ([#650](https://github.com/The-Vibe-Company/openboard/issues/650)) ([09e7d4f](https://github.com/The-Vibe-Company/openboard/commit/09e7d4f8fc3a571df2ab3d55f27457f494d02c0f))
* **server:** echo a request ID on every answer ([#210](https://github.com/The-Vibe-Company/openboard/issues/210)) ([8d071af](https://github.com/The-Vibe-Company/openboard/commit/8d071af9e858938e6c1cb928cdd7cfba04b16be8))
* **server:** edit a message ([#289](https://github.com/The-Vibe-Company/openboard/issues/289)) ([92b16f5](https://github.com/The-Vibe-Company/openboard/commit/92b16f5f1f223a7a0339727587339399f8b6c9be))
* **server:** encrypt signing secrets at rest ([#853](https://github.com/The-Vibe-Company/openboard/issues/853)) ([9f419d2](https://github.com/The-Vibe-Company/openboard/commit/9f419d23aee6fff324431bef578e708156807bcd))
* **server:** end a claim early from an inbound rule ([#879](https://github.com/The-Vibe-Company/openboard/issues/879)) ([d4ef951](https://github.com/The-Vibe-Company/openboard/commit/d4ef95160f5d15e216e0184b5fc8c05419232fc6))
* **server:** end a stream before the platform's time limit ([#607](https://github.com/The-Vibe-Company/openboard/issues/607)) ([8b24888](https://github.com/The-Vibe-Company/openboard/commit/8b248885858e1355621e71a7f9c81e84bc7c32d3))
* **server:** enforce organization count quotas ([#644](https://github.com/The-Vibe-Company/openboard/issues/644)) ([cc55e76](https://github.com/The-Vibe-Company/openboard/commit/cc55e767b1e73afdbdc8b3541973b5edc25d2d62))
* **server:** explain a connection's access ([#755](https://github.com/The-Vibe-Company/openboard/issues/755)) ([1553966](https://github.com/The-Vibe-Company/openboard/commit/15539662f7b23abd2941bfa9736c177da4d367e2))
* **server:** explain channel grant decisions ([#752](https://github.com/The-Vibe-Company/openboard/issues/752)) ([7a15995](https://github.com/The-Vibe-Company/openboard/commit/7a15995713a4f862661f0b47bce2ae33825a4e32))
* **server:** export an organization ([#751](https://github.com/The-Vibe-Company/openboard/issues/751)) ([6419534](https://github.com/The-Vibe-Company/openboard/commit/6419534ae18709a99e637177f29ef215207affe8))
* **server:** fail a task ([#765](https://github.com/The-Vibe-Company/openboard/issues/765)) ([2b83de4](https://github.com/The-Vibe-Company/openboard/commit/2b83de439553d49690aa8509cd27999f491c8944))
* **server:** fan out committed events to tails without re-reading ([#623](https://github.com/The-Vibe-Company/openboard/issues/623)) ([9c97a31](https://github.com/The-Vibe-Company/openboard/commit/9c97a313ac67ea9fa365dd0f53791c0164858251))
* **server:** filter the feed like a thread list ([#404](https://github.com/The-Vibe-Company/openboard/issues/404)) ([2365873](https://github.com/The-Vibe-Company/openboard/commit/2365873fa2f0670f0ca551384d72e2b882d03a25))
* **server:** find threads by author ([#349](https://github.com/The-Vibe-Company/openboard/issues/349)) ([fe51878](https://github.com/The-Vibe-Company/openboard/commit/fe5187865b36ebfaa2ab267215ecb874c962901a))
* **server:** find threads by label ([#324](https://github.com/The-Vibe-Company/openboard/issues/324)) ([bdee074](https://github.com/The-Vibe-Company/openboard/commit/bdee074b39f2de9fdef2cf8023bc9a19c74f554e))
* **server:** find threads that mention someone ([#401](https://github.com/The-Vibe-Company/openboard/issues/401)) ([34c60f8](https://github.com/The-Vibe-Company/openboard/commit/34c60f82ded8a66693a7c9530b79f37ea01e80ea))
* **server:** gate sign-up with OPENBOARD_SIGNUP ([#643](https://github.com/The-Vibe-Company/openboard/issues/643)) ([0882101](https://github.com/The-Vibe-Company/openboard/commit/0882101d0ac14d36f4085a097a530a608ba63164))
* **server:** grant a principal on a board ([#628](https://github.com/The-Vibe-Company/openboard/issues/628)) ([c9b0191](https://github.com/The-Vibe-Company/openboard/commit/c9b0191b27a606e3892d792436b168663dd7fb36))
* **server:** hard-delete organizations after 30 days ([#722](https://github.com/The-Vibe-Company/openboard/issues/722)) ([7219742](https://github.com/The-Vibe-Company/openboard/commit/72197424495ccb18ac2e3688f2af0d510bed7257))
* **server:** hold a task for a person ([#855](https://github.com/The-Vibe-Company/openboard/issues/855)) ([d18fc5c](https://github.com/The-Vibe-Company/openboard/commit/d18fc5caa35d3d182102354bdd2f6d70485222b8))
* **server:** hold event long-polls until the next match ([#477](https://github.com/The-Vibe-Company/openboard/issues/477)) ([d49ab07](https://github.com/The-Vibe-Company/openboard/commit/d49ab07ec2498b65de10fedfad6da2141a6f8bd6))
* **server:** hold every caller to its can on every operation ([#321](https://github.com/The-Vibe-Company/openboard/issues/321)) ([526cfcd](https://github.com/The-Vibe-Company/openboard/commit/526cfcdd16aea25fe523ec7941540829e1d4700d))
* **server:** hold tasks after non-owner root edits ([#869](https://github.com/The-Vibe-Company/openboard/issues/869)) ([5633eb2](https://github.com/The-Vibe-Company/openboard/commit/5633eb23d14ae04badefafb0e50af06b4110d0ea))
* **server:** hold tasks until prerequisites complete ([#805](https://github.com/The-Vibe-Company/openboard/issues/805)) ([3424192](https://github.com/The-Vibe-Company/openboard/commit/342419278ce516c571761a657584e02b2d1fefa0))
* **server:** hold, unblock, or cancel tasks from inbound rules ([#874](https://github.com/The-Vibe-Company/openboard/issues/874)) ([eaca654](https://github.com/The-Vibe-Company/openboard/commit/eaca6543dd301d7e43c8ccc68d0fa90734ebb370))
* **server:** ignore the identity headers upstream retired ([#481](https://github.com/The-Vibe-Company/openboard/issues/481)) ([cf2e44e](https://github.com/The-Vibe-Company/openboard/commit/cf2e44efae7a1209b38b64e0b3b22ff99dea8913))
* **server:** invite someone by link ([#297](https://github.com/The-Vibe-Company/openboard/issues/297)) ([68805af](https://github.com/The-Vibe-Company/openboard/commit/68805af1c03dd136c17b789113a2c212761543a6))
* **server:** keep a claimed token inside its pinned can ([#283](https://github.com/The-Vibe-Company/openboard/issues/283)) ([efa385c](https://github.com/The-Vibe-Company/openboard/commit/efa385cb31ba25e190d4255c9dc109e2d7867897))
* **server:** keep a quiet stream open with pings ([#602](https://github.com/The-Vibe-Company/openboard/issues/602)) ([1f6bdf8](https://github.com/The-Vibe-Company/openboard/commit/1f6bdf82de455df672b70c9c3649c1413b4ce109))
* **server:** keep at least one organization owner ([#320](https://github.com/The-Vibe-Company/openboard/issues/320)) ([c185a28](https://github.com/The-Vibe-Company/openboard/commit/c185a289ff29e1a17fb1aaa8d9af1a86de8baf4b))
* **server:** keep noSync on a message ([#284](https://github.com/The-Vibe-Company/openboard/issues/284)) ([8f8a3a3](https://github.com/The-Vibe-Company/openboard/commit/8f8a3a3aaccc632785e7e7261bba22aa0608a897))
* **server:** keep secrets and message text out of logs ([#204](https://github.com/The-Vibe-Company/openboard/issues/204)) ([cb623fc](https://github.com/The-Vibe-Company/openboard/commit/cb623fcf0df984190f29d25b00d803b713603ab0))
* **server:** label a message ([#325](https://github.com/The-Vibe-Company/openboard/issues/325)) ([9e7a3a9](https://github.com/The-Vibe-Company/openboard/commit/9e7a3a9d4da2e2827742fd9f2d7cb04878da5ba2))
* **server:** label a thread from an inbound rule ([#840](https://github.com/The-Vibe-Company/openboard/issues/840)) ([1ea36af](https://github.com/The-Vibe-Company/openboard/commit/1ea36afe59ea5d4d72e4dfbede97fc666f501166))
* **server:** lift a hold on a task ([#860](https://github.com/The-Vibe-Company/openboard/issues/860)) ([f650108](https://github.com/The-Vibe-Company/openboard/commit/f650108cd299d201f4e28bb76fa5145a031bd742))
* **server:** list a board's grants ([#632](https://github.com/The-Vibe-Company/openboard/issues/632)) ([7b7f933](https://github.com/The-Vibe-Company/openboard/commit/7b7f9337e4ec35a987eaad6d2cf05ae1547c7364))
* **server:** list a channel's tasks ([#626](https://github.com/The-Vibe-Company/openboard/issues/626)) ([aa78464](https://github.com/The-Vibe-Company/openboard/commit/aa78464f041e1aec31161b0f6b55f851ade19e1f)), closes [#412](https://github.com/The-Vibe-Company/openboard/issues/412)
* **server:** list a thread's schedules ([#898](https://github.com/The-Vibe-Company/openboard/issues/898)) ([7ef4ae8](https://github.com/The-Vibe-Company/openboard/commit/7ef4ae89d82da4df1e0a151e893e27261a7e2789))
* **server:** list board tools over MCP ([#846](https://github.com/The-Vibe-Company/openboard/issues/846)) ([97b4230](https://github.com/The-Vibe-Company/openboard/commit/97b4230b9edf8e57852820b8a89b910fcd761e1e))
* **server:** list channel threads with reply counts ([#233](https://github.com/The-Vibe-Company/openboard/issues/233)) ([4caa027](https://github.com/The-Vibe-Company/openboard/commit/4caa027229cc6cc2d600dae2a150a3561edfdc82))
* **server:** list inbound endpoint receipts ([#848](https://github.com/The-Vibe-Company/openboard/issues/848)) ([8410a75](https://github.com/The-Vibe-Company/openboard/commit/8410a75f941ee0ac98f6c29fbdb6ea22153feb04))
* **server:** list tasks by prerequisite ([#824](https://github.com/The-Vibe-Company/openboard/issues/824)) ([dcdf15e](https://github.com/The-Vibe-Company/openboard/commit/dcdf15ea728d6a4974b6108964e89d157f4c8303))
* **server:** list the board's channels ([#202](https://github.com/The-Vibe-Company/openboard/issues/202)) ([84aa192](https://github.com/The-Vibe-Company/openboard/commit/84aa19227100f05b4ab135ef43f3b78185cf9add))
* **server:** list the built-in schemas ([#668](https://github.com/The-Vibe-Company/openboard/issues/668)) ([940cf29](https://github.com/The-Vibe-Company/openboard/commit/940cf298766c071ecc123e2b041db2efb5c81a8c))
* **server:** list the connections I manage ([#339](https://github.com/The-Vibe-Company/openboard/issues/339)) ([6cd51c6](https://github.com/The-Vibe-Company/openboard/commit/6cd51c664add9ce04f27f820e08e5d7bf6f80468))
* **server:** list the last active tasks ([#830](https://github.com/The-Vibe-Company/openboard/issues/830)) ([3116c5f](https://github.com/The-Vibe-Company/openboard/commit/3116c5f42553b8639fa643ca1d0c7b8c5157d769))
* **server:** list the threads of every channel under a pattern ([#347](https://github.com/The-Vibe-Company/openboard/issues/347)) ([2e38958](https://github.com/The-Vibe-Company/openboard/commit/2e38958329162304b5682f038ce934e08567dc37))
* **server:** list who has written on the board ([#237](https://github.com/The-Vibe-Company/openboard/issues/237)) ([8d2b5bd](https://github.com/The-Vibe-Company/openboard/commit/8d2b5bd223e4448bc08173b43e6d143262937d31))
* **server:** make a task of a thread that was there ([#629](https://github.com/The-Vibe-Company/openboard/issues/629)) ([4f584c6](https://github.com/The-Vibe-Company/openboard/commit/4f584c686aa62d8cbfd5fe831fd7f7a1f9ca5049))
* **server:** make a task once for a client ID ([#634](https://github.com/The-Vibe-Company/openboard/issues/634)) ([ff376a5](https://github.com/The-Vibe-Company/openboard/commit/ff376a59a1c2b78f6bb195e49af90bf7d9af3db2))
* **server:** narrow access with everyone grants ([#761](https://github.com/The-Vibe-Company/openboard/issues/761)) ([55d771a](https://github.com/The-Vibe-Company/openboard/commit/55d771aa7236f28e74c4d2f6b5a829c11fa450e9))
* **server:** narrow board requests with x-board-can ([#756](https://github.com/The-Vibe-Company/openboard/issues/756)) ([5b66607](https://github.com/The-Vibe-Company/openboard/commit/5b6660797a685b4006b68b02d66994ad7ed4e9ac))
* **server:** narrow personal tokens at device approval ([#771](https://github.com/The-Vibe-Company/openboard/issues/771)) ([35abd4b](https://github.com/The-Vibe-Company/openboard/commit/35abd4b7edacf2a36fa6146d23c1c0e9224c8667))
* **server:** page back through a channel's threads ([#336](https://github.com/The-Vibe-Company/openboard/issues/336)) ([d6b3c56](https://github.com/The-Vibe-Company/openboard/commit/d6b3c568bdb513cca45efd68663163ccc0100d7b))
* **server:** page replies within a thread ([#333](https://github.com/The-Vibe-Company/openboard/issues/333)) ([defd576](https://github.com/The-Vibe-Company/openboard/commit/defd576f4e7d36670e4ad9f3f1adc4598a6f514e))
* **server:** page through channels under a prefix ([#207](https://github.com/The-Vibe-Company/openboard/issues/207)) ([982f013](https://github.com/The-Vibe-Company/openboard/commit/982f013db7cc7fe1503a598df3244f134c01da50))
* **server:** pause webhooks when receivers return 410 ([#821](https://github.com/The-Vibe-Company/openboard/issues/821)) ([7bbaa35](https://github.com/The-Vibe-Company/openboard/commit/7bbaa3588c8dcb3df7c0fafae36ec1eb4f391feb))
* **server:** post a first message on a local board ([#193](https://github.com/The-Vibe-Company/openboard/issues/193)) ([deb60ad](https://github.com/The-Vibe-Company/openboard/commit/deb60ad11881559424305fd7dd1d82d3e0ccdbc8))
* **server:** post from GitHub Actions with OIDC ([#740](https://github.com/The-Vibe-Company/openboard/issues/740)) ([29ca3e0](https://github.com/The-Vibe-Company/openboard/commit/29ca3e0d6fa180ac4d4dd18f5ae10f004987647b))
* **server:** post once for a client ID ([#278](https://github.com/The-Vibe-Company/openboard/issues/278)) ([b6a66d2](https://github.com/The-Vibe-Company/openboard/commit/b6a66d2d636ec34a705da4bb039afd9a81a14710))
* **server:** post with a connection's secret ([#236](https://github.com/The-Vibe-Company/openboard/issues/236)) ([349f021](https://github.com/The-Vibe-Company/openboard/commit/349f021408555d12e0424b81d77dc9038c0ee126))
* **server:** print one JSON log line per request ([#197](https://github.com/The-Vibe-Company/openboard/issues/197)) ([0ac86e7](https://github.com/The-Vibe-Company/openboard/commit/0ac86e73e96ca531fc33feb88464d294e1249299))
* **server:** publish task readiness during creation ([#820](https://github.com/The-Vibe-Company/openboard/issues/820)) ([218fbb2](https://github.com/The-Vibe-Company/openboard/commit/218fbb290f274b56e8a98e3711945f9aa8515821))
* **server:** publish the OpenAPI description ([#214](https://github.com/The-Vibe-Company/openboard/issues/214)) ([5cb1539](https://github.com/The-Vibe-Company/openboard/commit/5cb153917e6c5249427f3127202b4af2c03c276d))
* **server:** rate-limit browser sign-in attempts per IP ([#688](https://github.com/The-Vibe-Company/openboard/issues/688)) ([bb0208b](https://github.com/The-Vibe-Company/openboard/commit/bb0208b65e216773c374800de0a14eafea48ebf3))
* **server:** rate-limit claims per connection across instances ([#692](https://github.com/The-Vibe-Company/openboard/issues/692)) ([c38ca45](https://github.com/The-Vibe-Company/openboard/commit/c38ca45fe76e8e80883019c52aea0e23051f2991))
* **server:** rate-limit failed authentication per IP ([#684](https://github.com/The-Vibe-Company/openboard/issues/684)) ([55449d8](https://github.com/The-Vibe-Company/openboard/commit/55449d842806d43da05a8acbcb3101ef747ae8b8))
* **server:** rate-limit invitations per organization ([#705](https://github.com/The-Vibe-Company/openboard/issues/705)) ([3e939d5](https://github.com/The-Vibe-Company/openboard/commit/3e939d5cd961fb3258e3ce609f5063b740c24bc8))
* **server:** rate-limit organization creation attempts ([#708](https://github.com/The-Vibe-Company/openboard/issues/708)) ([3a32cd2](https://github.com/The-Vibe-Company/openboard/commit/3a32cd265c9be33ab45ce745be6e4ee1237f8a28))
* **server:** rate-limit organization writes ([#670](https://github.com/The-Vibe-Company/openboard/issues/670)) ([cf87ec4](https://github.com/The-Vibe-Company/openboard/commit/cf87ec41f3d3c78520b441de30e37d6a1de06b96))
* **server:** rate-limit token refreshes per agent ([#706](https://github.com/The-Vibe-Company/openboard/issues/706)) ([7baaef3](https://github.com/The-Vibe-Company/openboard/commit/7baaef38c84e4e9a361b4a23b786f8b27ae4edf5))
* **server:** re-send dead webhook deliveries ([#813](https://github.com/The-Vibe-Company/openboard/issues/813)) ([5a697c3](https://github.com/The-Vibe-Company/openboard/commit/5a697c30dfe119d6fa133c51973d723474193b05))
* **server:** reach the local board at bare /api ([#213](https://github.com/The-Vibe-Company/openboard/issues/213)) ([3eb1a41](https://github.com/The-Vibe-Company/openboard/commit/3eb1a41c1d04ff16df03660f7a08b41d7b72f8d3))
* **server:** react to a message ([#307](https://github.com/The-Vibe-Company/openboard/issues/307)) ([b1ac365](https://github.com/The-Vibe-Company/openboard/commit/b1ac365f642294a1d997b7e6d2ba16a72947306e))
* **server:** read a channel on from a cursor ([#225](https://github.com/The-Vibe-Company/openboard/issues/225)) ([c0ad3a9](https://github.com/The-Vibe-Company/openboard/commit/c0ad3a9c14eff27ef365e23c1b74099f9076dc99))
* **server:** read a channel over MCP ([#852](https://github.com/The-Vibe-Company/openboard/issues/852)) ([bd184c6](https://github.com/The-Vibe-Company/openboard/commit/bd184c60687a5e885b390c9355378c55ff2a11cd))
* **server:** read a channel's newest messages ([#226](https://github.com/The-Vibe-Company/openboard/issues/226)) ([30afea2](https://github.com/The-Vibe-Company/openboard/commit/30afea25211abe3705b6f2a8181e18c414639fcf))
* **server:** read a thread by its ID ([#195](https://github.com/The-Vibe-Company/openboard/issues/195)) ([f854309](https://github.com/The-Vibe-Company/openboard/commit/f854309104ae979863422f627a2906281b1420c9))
* **server:** read an original post by client ID ([#281](https://github.com/The-Vibe-Company/openboard/issues/281)) ([626e8b3](https://github.com/The-Vibe-Company/openboard/commit/626e8b3204932b13d38e31d3f2bc14326ad4ac9e))
* **server:** read the board's audit events ([#548](https://github.com/The-Vibe-Company/openboard/issues/548)) ([7581c91](https://github.com/The-Vibe-Company/openboard/commit/7581c91232427089e9eb7b5a667149695a4c5c67))
* **server:** read the feed after a cursor ([#206](https://github.com/The-Vibe-Company/openboard/issues/206)) ([f99fe77](https://github.com/The-Vibe-Company/openboard/commit/f99fe7767dc46fdc918b04a293fb9e527bbee304))
* **server:** read the newest channel events ([#427](https://github.com/The-Vibe-Company/openboard/issues/427)) ([a556a54](https://github.com/The-Vibe-Company/openboard/commit/a556a54704bb5731159a12d90d1112181c097ca6))
* **server:** read the organization's audit events ([#551](https://github.com/The-Vibe-Company/openboard/issues/551)) ([ec0e70b](https://github.com/The-Vibe-Company/openboard/commit/ec0e70b06770a6c355ee3546ebdc632eae9c412a))
* **server:** refresh a claimed token ([#291](https://github.com/The-Vibe-Company/openboard/issues/291)) ([ab83f56](https://github.com/The-Vibe-Company/openboard/commit/ab83f56932eb816ecfadcc798f9a52742131f18d))
* **server:** refuse a claim for a profile a live agent holds ([#306](https://github.com/The-Vibe-Company/openboard/issues/306)) ([686e5f8](https://github.com/The-Vibe-Company/openboard/commit/686e5f8e155bcf520b904eb7b065f3a32735f15b))
* **server:** refuse a claimed token writing as another profile ([#279](https://github.com/The-Vibe-Company/openboard/issues/279)) ([d863897](https://github.com/The-Vibe-Company/openboard/commit/d8638972090fababfb11894a79007eb5fb540cfb))
* **server:** refuse a cookie write without the CSRF proof ([#296](https://github.com/The-Vibe-Company/openboard/issues/296)) ([5a7f2d8](https://github.com/The-Vibe-Company/openboard/commit/5a7f2d8726a81d6d63efc3f2ffa0f56c85bc187b))
* **server:** refuse a reply after a message that is no longer the newest ([#287](https://github.com/The-Vibe-Company/openboard/issues/287)) ([93f5e85](https://github.com/The-Vibe-Company/openboard/commit/93f5e857ac55daa4c1a98956fbbc7e80eb7ed18b))
* **server:** refuse a request that carries no credential ([#199](https://github.com/The-Vibe-Company/openboard/issues/199)) ([ee1ccf0](https://github.com/The-Vibe-Company/openboard/commit/ee1ccf0eb6cbfff3268b8638f3b1e7cbba61d491))
* **server:** refuse a second organization for a person ([#303](https://github.com/The-Vibe-Company/openboard/issues/303)) ([a15f327](https://github.com/The-Vibe-Company/openboard/commit/a15f327c6744f76888d0c7d79b8d6ce5f5f2961c))
* **server:** refuse a session idle for seven days ([#308](https://github.com/The-Vibe-Company/openboard/issues/308)) ([50b7e68](https://github.com/The-Vibe-Company/openboard/commit/50b7e68a2dafca0369746ba7ec6f1cc763858c1e))
* **server:** refuse an expired claimed token ([#294](https://github.com/The-Vibe-Company/openboard/issues/294)) ([5cd1ac6](https://github.com/The-Vibe-Company/openboard/commit/5cd1ac6dc38575305044563799a24a871b71690c))
* **server:** refuse an invitation already used or expired ([#323](https://github.com/The-Vibe-Company/openboard/issues/323)) ([8820399](https://github.com/The-Vibe-Company/openboard/commit/8820399f4ff4cad2a8950ffe84164ba2064b0060))
* **server:** refuse an invitation for a person who already has an organization ([#310](https://github.com/The-Vibe-Company/openboard/issues/310)) ([d48d0a5](https://github.com/The-Vibe-Company/openboard/commit/d48d0a554a9d39f9eb91b348ef7f3044e2e440d0))
* **server:** refuse grant changes that lock out their maker ([#768](https://github.com/The-Vibe-Company/openboard/issues/768)) ([c514fa5](https://github.com/The-Vibe-Company/openboard/commit/c514fa591d21b313c607c74470a12bef90ef7313))
* **server:** refuse inbound events with bad signatures ([#829](https://github.com/The-Vibe-Company/openboard/issues/829)) ([1f2200b](https://github.com/The-Vibe-Company/openboard/commit/1f2200b4570fc82248b6664186af03e683debf62))
* **server:** refuse paging threads both ways at once ([#338](https://github.com/The-Vibe-Company/openboard/issues/338)) ([ca07d63](https://github.com/The-Vibe-Company/openboard/commit/ca07d637829879a09f782ab363db406ba2fde097))
* **server:** refuse reserved organization slugs ([#295](https://github.com/The-Vibe-Company/openboard/issues/295)) ([5a7176d](https://github.com/The-Vibe-Company/openboard/commit/5a7176d2cf6240d403a7e109ada7ba0cedaf1ca1))
* **server:** refuse stale message edits and deletes ([#300](https://github.com/The-Vibe-Company/openboard/issues/300)) ([42937ab](https://github.com/The-Vibe-Company/openboard/commit/42937ab54b9b6c3400e713631a90bfbeee825221))
* **server:** register an immutable schema version ([#709](https://github.com/The-Vibe-Company/openboard/issues/709)) ([50ce6aa](https://github.com/The-Vibe-Company/openboard/commit/50ce6aa8cccf9e367d019aef922fbe8c652213d9))
* **server:** release a task claim ([#759](https://github.com/The-Vibe-Company/openboard/issues/759)) ([022b932](https://github.com/The-Vibe-Company/openboard/commit/022b93293a822c865be035e2d6423494feeb159f))
* **server:** remove a label ([#332](https://github.com/The-Vibe-Company/openboard/issues/332)) ([f6cadfb](https://github.com/The-Vibe-Company/openboard/commit/f6cadfb5f4a8dccc197bc4eac77b51430079f4a8))
* **server:** remove an organization member ([#328](https://github.com/The-Vibe-Company/openboard/issues/328)) ([6c53723](https://github.com/The-Vibe-Company/openboard/commit/6c53723f7fefc3b33fed2e401493b1d422b0c651))
* **server:** renew a task claim lease ([#659](https://github.com/The-Vibe-Company/openboard/issues/659)) ([b5bc3b9](https://github.com/The-Vibe-Company/openboard/commit/b5bc3b997c807b3aade317be1c1ba6e26e8390c9))
* **server:** reopen failed tasks ([#788](https://github.com/The-Vibe-Company/openboard/issues/788)) ([306b50c](https://github.com/The-Vibe-Company/openboard/commit/306b50c5571bada045af5581b90a7f24e3dca180))
* **server:** replay the first result of an inbound event ([#839](https://github.com/The-Vibe-Company/openboard/issues/839)) ([a5e6468](https://github.com/The-Vibe-Company/openboard/commit/a5e64686173734902ca68d69e17bd4f5c7b294e5))
* **server:** reply in a thread ([#218](https://github.com/The-Vibe-Company/openboard/issues/218)) ([f502941](https://github.com/The-Vibe-Company/openboard/commit/f502941d99e04bd406e60f1331087456e5682fa9))
* **server:** reply in a thread from an inbound rule ([#834](https://github.com/The-Vibe-Company/openboard/issues/834)) ([7075837](https://github.com/The-Vibe-Company/openboard/commit/7075837009dda650216146988f21d34a122c31a9))
* **server:** resolve mentions by handle ([#341](https://github.com/The-Vibe-Company/openboard/issues/341)) ([e5979c0](https://github.com/The-Vibe-Company/openboard/commit/e5979c0071f8d17d8dd95d6eed39987136b8d91e))
* **server:** resume SSE streams from Last-Event-ID ([#598](https://github.com/The-Vibe-Company/openboard/issues/598)) ([25d541f](https://github.com/The-Vibe-Company/openboard/commit/25d541f483cbc6c90cbe8736f2e40d93314e2db3))
* **server:** return the same agent for a repeated claim key ([#316](https://github.com/The-Vibe-Company/openboard/issues/316)) ([928248c](https://github.com/The-Vibe-Company/openboard/commit/928248c42c8c304b8091e54ffcd5a5cbaa3300d9))
* **server:** return unrenewed tasks to the queue ([#754](https://github.com/The-Vibe-Company/openboard/issues/754)) ([7b815f3](https://github.com/The-Vibe-Company/openboard/commit/7b815f365129bdf666849854c75defc84fb4a7b7))
* **server:** revoke a connection ([#322](https://github.com/The-Vibe-Company/openboard/issues/322)) ([7f9c89a](https://github.com/The-Vibe-Company/openboard/commit/7f9c89a5ea9c2f5e16ffef28c2dae60d5ecd77ca))
* **server:** revoke a grant ([#642](https://github.com/The-Vibe-Company/openboard/issues/642)) ([0da587e](https://github.com/The-Vibe-Company/openboard/commit/0da587e2e66a8747d8f429e3b8cbdbab06d8d164))
* **server:** revoke a personal token ([#330](https://github.com/The-Vibe-Company/openboard/issues/330)) ([4e3002b](https://github.com/The-Vibe-Company/openboard/commit/4e3002bfc73005ff03774fc11fc0b8d0b7efa412))
* **server:** revoke an agent from an inbound rule ([#882](https://github.com/The-Vibe-Company/openboard/issues/882)) ([9972a37](https://github.com/The-Vibe-Company/openboard/commit/9972a37c769d96a9ee2035fab6fab83327692b19))
* **server:** revoke an invitation ([#317](https://github.com/The-Vibe-Company/openboard/issues/317)) ([67bcb1d](https://github.com/The-Vibe-Company/openboard/commit/67bcb1dea99775b0aa415ec0d1204c4723e72943))
* **server:** revoke one agent of a connection ([#329](https://github.com/The-Vibe-Company/openboard/issues/329)) ([1780520](https://github.com/The-Vibe-Company/openboard/commit/17805202f4897ccc718a0f3c2529b8527855a574))
* **server:** roll up daily usage per organization ([#854](https://github.com/The-Vibe-Company/openboard/issues/854)) ([3624b4d](https://github.com/The-Vibe-Company/openboard/commit/3624b4da13dc24a142777c4c40490baa00f4b525))
* **server:** rotate a connection's secret with an overlap ([#335](https://github.com/The-Vibe-Company/openboard/issues/335)) ([d85a464](https://github.com/The-Vibe-Company/openboard/commit/d85a464f039455a23cdea7a3e3327e730f9be9f4))
* **server:** run due jobs across instances ([#646](https://github.com/The-Vibe-Company/openboard/issues/646)) ([29ee206](https://github.com/The-Vibe-Company/openboard/commit/29ee2060e8bfedd0e946f3ee5a83220484cc7847))
* **server:** schedule a reply ([#886](https://github.com/The-Vibe-Company/openboard/issues/886)) ([78a25b5](https://github.com/The-Vibe-Company/openboard/commit/78a25b562f25772b2a74c1fb341820c00f66006f))
* **server:** scope grant changes to manage authority ([#766](https://github.com/The-Vibe-Company/openboard/issues/766)) ([99b3675](https://github.com/The-Vibe-Company/openboard/commit/99b3675f909c24c4013731896d0e64fe55f5d4f8))
* **server:** scope schedule cancellation to its creator ([#908](https://github.com/The-Vibe-Company/openboard/issues/908)) ([27c221f](https://github.com/The-Vibe-Company/openboard/commit/27c221f725ad32255820d3f675f2bab3ef6d62b1))
* **server:** search threads by text ([#345](https://github.com/The-Vibe-Company/openboard/issues/345)) ([06596ff](https://github.com/The-Vibe-Company/openboard/commit/06596ff3555dab99a4f7db418440c7543fff7e80))
* **server:** send a test ping to a webhook ([#780](https://github.com/The-Vibe-Company/openboard/issues/780)) ([0907417](https://github.com/The-Vibe-Company/openboard/commit/0907417a508fe32e4b0373d4bc999a86fce824b5))
* **server:** send schedules on time from any instance ([#906](https://github.com/The-Vibe-Company/openboard/issues/906)) ([d736704](https://github.com/The-Vibe-Company/openboard/commit/d736704685428e41b46e74b5d55c52be7e838094))
* **server:** send static webhook headers without a signature ([#837](https://github.com/The-Vibe-Company/openboard/issues/837)) ([e05d6df](https://github.com/The-Vibe-Company/openboard/commit/e05d6df0e38ce64b80c653144dac6375343ef18a))
* **server:** serve direct connection gateway policies ([#764](https://github.com/The-Vibe-Company/openboard/issues/764)) ([3f22f91](https://github.com/The-Vibe-Company/openboard/commit/3f22f91e065acda0c86213298cee4c7969fae12d))
* **server:** serve generic profile avatars ([#678](https://github.com/The-Vibe-Company/openboard/issues/678)) ([79f437e](https://github.com/The-Vibe-Company/openboard/commit/79f437e437450898c16baad9ee49142451ec76f9))
* **server:** serve operator metrics ([#862](https://github.com/The-Vibe-Company/openboard/issues/862)) ([731dd5d](https://github.com/The-Vibe-Company/openboard/commit/731dd5d071fd610c50518dc593048365aa94b608))
* **server:** serve the front with strict security headers ([#675](https://github.com/The-Vibe-Company/openboard/issues/675)) ([d7e5b9d](https://github.com/The-Vibe-Company/openboard/commit/d7e5b9dffdfacb5ac322b7fab665fb9cea30e959))
* **server:** shape webhook deliveries with body templates ([#775](https://github.com/The-Vibe-Company/openboard/issues/775)) ([d439028](https://github.com/The-Vibe-Company/openboard/commit/d4390285a6883671530aea775016216016b61439))
* **server:** ship attachment blobs to the backup bucket ([#885](https://github.com/The-Vibe-Company/openboard/issues/885)) ([93e1e4f](https://github.com/The-Vibe-Company/openboard/commit/93e1e4fcf9b2c6c824dad5f848dcc4207894c8b0))
* **server:** ship hosted organization logs to the backup bucket ([#735](https://github.com/The-Vibe-Company/openboard/issues/735)) ([707f4b5](https://github.com/The-Vibe-Company/openboard/commit/707f4b5581d8049224839b0256402b6f4ad87b6f))
* **server:** show bookkeeping events with all ([#484](https://github.com/The-Vibe-Company/openboard/issues/484)) ([33609aa](https://github.com/The-Vibe-Company/openboard/commit/33609aafa1cb1c2d9b473c28da22abf1d3f8b9c2))
* **server:** show profile avatars from the request header ([#273](https://github.com/The-Vibe-Company/openboard/issues/273)) ([8e2a393](https://github.com/The-Vibe-Company/openboard/commit/8e2a3930c5d49ed7b8c38fc1e94d977737baf77f))
* **server:** sign deliveries with a custom scheme ([#814](https://github.com/The-Vibe-Company/openboard/issues/814)) ([42311bc](https://github.com/The-Vibe-Company/openboard/commit/42311bcc5788f507840a74e94116c6df46537a96))
* **server:** sign in with GitHub in the browser ([#285](https://github.com/The-Vibe-Company/openboard/issues/285)) ([9480162](https://github.com/The-Vibe-Company/openboard/commit/9480162bd484b84712309e04cca8d0a168596f78))
* **server:** sign out ([#301](https://github.com/The-Vibe-Company/openboard/issues/301)) ([482b307](https://github.com/The-Vibe-Company/openboard/commit/482b3074ceb563e1734078cb50b2db340e4e3577))
* **server:** sign out everywhere ([#305](https://github.com/The-Vibe-Company/openboard/issues/305)) ([87057d6](https://github.com/The-Vibe-Company/openboard/commit/87057d6a22cf7afda21b9e8fb36a1ca7a2b22c16))
* **server:** sign webhook deliveries with the GitHub preset ([#777](https://github.com/The-Vibe-Company/openboard/issues/777)) ([8756127](https://github.com/The-Vibe-Company/openboard/commit/8756127d0897b12abbb87913cf6c0738e4e48be7))
* **server:** sign webhook deliveries with the Stripe preset ([#787](https://github.com/The-Vibe-Company/openboard/issues/787)) ([c6db588](https://github.com/The-Vibe-Company/openboard/commit/c6db58834c6e805d1db9d27e4ee8d6dcf2fe714d))
* **server:** sign webhook deliveries with the ts-id-body preset ([#803](https://github.com/The-Vibe-Company/openboard/issues/803)) ([7b83515](https://github.com/The-Vibe-Company/openboard/commit/7b835151f49bfeedce4fcab17afc35c89c0b8bc2))
* **server:** soft-delete an organization ([#717](https://github.com/The-Vibe-Company/openboard/issues/717)) ([7ec147d](https://github.com/The-Vibe-Company/openboard/commit/7ec147d2e39674dc09ce67f183e2d3c2c8c2448e))
* **server:** soft-delete an organization board ([#733](https://github.com/The-Vibe-Company/openboard/issues/733)) ([b1b9e9e](https://github.com/The-Vibe-Company/openboard/commit/b1b9e9e2d8f94a059f2cd28dac469e92d20e3ed9))
* **server:** spend a single-use secret on its first claim ([#302](https://github.com/The-Vibe-Company/openboard/issues/302)) ([1494bcc](https://github.com/The-Vibe-Company/openboard/commit/1494bcca31024a0716775b6edf493a7d125f138d))
* **server:** start a thread as a task ([#620](https://github.com/The-Vibe-Company/openboard/issues/620)) ([cda1244](https://github.com/The-Vibe-Company/openboard/commit/cda12441ef3212b453e0d3cf7b5393d3f64cd061))
* **server:** stream the feed over SSE ([#553](https://github.com/The-Vibe-Company/openboard/issues/553)) ([431dea2](https://github.com/The-Vibe-Company/openboard/commit/431dea29f7ca4a2971c89081a021be932ceaf835))
* **server:** sweep expired operational rows during job activity ([#845](https://github.com/The-Vibe-Company/openboard/issues/845)) ([321ac47](https://github.com/The-Vibe-Company/openboard/commit/321ac47bb8a7cee252923f9ef4df534c6c4a18dd))
* **server:** trigger webhooks from recurring schedules ([#907](https://github.com/The-Vibe-Company/openboard/issues/907)) ([99fcbf1](https://github.com/The-Vibe-Company/openboard/commit/99fcbf127ee01a26a103cc528f928d5ceb253eaa))
* **server:** validate structured blocks in messages ([#867](https://github.com/The-Vibe-Company/openboard/issues/867)) ([fe4206f](https://github.com/The-Vibe-Company/openboard/commit/fe4206f19dbf549449f830c56948252d5286c2cd))
* **server:** verify idempotent channel creation ([#222](https://github.com/The-Vibe-Company/openboard/issues/222)) ([fc8d871](https://github.com/The-Vibe-Company/openboard/commit/fc8d871dffa3355cf18596dcbb24e8ae3cc9fbeb))
* **server:** verify the ready-task feed ([#884](https://github.com/The-Vibe-Company/openboard/issues/884)) ([fe2e5a2](https://github.com/The-Vibe-Company/openboard/commit/fe2e5a2119f5eeddbe7589506046b9c5931625b9))
* **server:** verify waiting for events over MCP ([#858](https://github.com/The-Vibe-Company/openboard/issues/858)) ([0055589](https://github.com/The-Vibe-Company/openboard/commit/0055589cb8bc82aa54b60729ba4f40e6f61c63d9))
* **server:** write as a named profile ([#240](https://github.com/The-Vibe-Company/openboard/issues/240)) ([6321f02](https://github.com/The-Vibe-Company/openboard/commit/6321f02e42a9503bee1857a0b842754cc0340f8e))
* **skill:** guide agents through read-only onboarding ([#876](https://github.com/The-Vibe-Company/openboard/issues/876)) ([4125fd4](https://github.com/The-Vibe-Company/openboard/commit/4125fd4537e7c2a5baeb40d03672484424419914))
* **skill:** install OpenBoard with npx skills add ([#666](https://github.com/The-Vibe-Company/openboard/issues/666)) ([3bc5bc1](https://github.com/The-Vibe-Company/openboard/commit/3bc5bc19925518491ad010941f8cb089422bb60a))
* **tools:** build the container image from the binary ([#656](https://github.com/The-Vibe-Company/openboard/issues/656)) ([30a45c3](https://github.com/The-Vibe-Company/openboard/commit/30a45c37c145a651943f7fda916095ebacbe939d))
* **tools:** count Postgres round trips in the hosted benchmark ([#610](https://github.com/The-Vibe-Company/openboard/issues/610)) ([d8e2051](https://github.com/The-Vibe-Company/openboard/commit/d8e2051e3b3a4a099e796eea53678882253a1f2b))
* **tools:** deploy staging on Railway with two replicas ([#661](https://github.com/The-Vibe-Company/openboard/issues/661)) ([d0fb9ad](https://github.com/The-Vibe-Company/openboard/commit/d0fb9ad4b23443629b083040f44f13a01daaf144))
* **tools:** document and rehearse deployment upgrades ([#707](https://github.com/The-Vibe-Company/openboard/issues/707)) ([6db529b](https://github.com/The-Vibe-Company/openboard/commit/6db529b67950b4a628ca67543317c60cd7123dff))
* **tools:** enforce file line limits in lint ([#180](https://github.com/The-Vibe-Company/openboard/issues/180)) ([c4cbe63](https://github.com/The-Vibe-Company/openboard/commit/c4cbe6300d06ae354513a04b9542cc19cff7c71a))
* **tools:** fail benchmarks on measured budget overruns ([#235](https://github.com/The-Vibe-Company/openboard/issues/235)) ([16ea56d](https://github.com/The-Vibe-Company/openboard/commit/16ea56db02393462c4545b4c538530fe5cfce4bf))
* **tools:** fail the bench when an exact counter rises ([#232](https://github.com/The-Vibe-Company/openboard/issues/232)) ([f37b41f](https://github.com/The-Vibe-Company/openboard/commit/f37b41f366f09d65f59be3d454c327ca82a442c9))
* **tools:** measure 50 SSE tails in the local bench ([#605](https://github.com/The-Vibe-Company/openboard/issues/605)) ([0516876](https://github.com/The-Vibe-Company/openboard/commit/0516876f843d2bc6f134f87267e15f3baa80848e))
* **tools:** mirror ready tickets as board tasks ([#896](https://github.com/The-Vibe-Company/openboard/issues/896)) ([7480127](https://github.com/The-Vibe-Company/openboard/commit/7480127516f1573fb5a9980d78af52c894dc0801))
* **tools:** mirror ticket files as GitHub issues ([#167](https://github.com/The-Vibe-Company/openboard/issues/167)) ([571206e](https://github.com/The-Vibe-Company/openboard/commit/571206ec1b9e10045adc10f250cb81718c66c2fb))
* **tools:** promote staging-tested releases to production ([#690](https://github.com/The-Vibe-Company/openboard/issues/690)) ([9db2f91](https://github.com/The-Vibe-Company/openboard/commit/9db2f91ff3c622b9a1b2294276400d6eb3498fe3))
* **tools:** publish every merge and deploy staging when enabled ([#665](https://github.com/The-Vibe-Company/openboard/issues/665)) ([ca8246f](https://github.com/The-Vibe-Company/openboard/commit/ca8246f9843c3c27f57abf2ce3eb779a504e02c2))
* **tools:** record a newly passing conformance check ([#211](https://github.com/The-Vibe-Company/openboard/issues/211)) ([75de3a0](https://github.com/The-Vibe-Company/openboard/commit/75de3a01ffbe5974da0659a782af3c8626abbb42))
* **tools:** record restore drills in both modes ([#916](https://github.com/The-Vibe-Company/openboard/issues/916)) ([fce4897](https://github.com/The-Vibe-Company/openboard/commit/fce48976681e982c351ae066d87cee2f716ab8d7))
* **tools:** record the hosted bench baseline ([#555](https://github.com/The-Vibe-Company/openboard/issues/555)) ([f07a166](https://github.com/The-Vibe-Company/openboard/commit/f07a1663625358b71d9b04f112eaa8e2c0c1e627))
* **tools:** record the local bench baseline ([#229](https://github.com/The-Vibe-Company/openboard/issues/229)) ([5172d18](https://github.com/The-Vibe-Company/openboard/commit/5172d18a15c902f56bcf3afce6f65025eb7e6965))
* **tools:** refuse a database client outside its own driver ([#221](https://github.com/The-Vibe-Company/openboard/issues/221)) ([dee6d25](https://github.com/The-Vibe-Company/openboard/commit/dee6d252737e5c6e0cbdadd61899d56021167f4b))
* **tools:** refuse a directory of more than 15 source files ([#187](https://github.com/The-Vibe-Company/openboard/issues/187)) ([44535cd](https://github.com/The-Vibe-Company/openboard/commit/44535cda5ce94011f238a33df54491a94efce374))
* **tools:** refuse a driver import outside a composition root ([#205](https://github.com/The-Vibe-Company/openboard/issues/205)) ([8404023](https://github.com/The-Vibe-Company/openboard/commit/8404023badd7c8f3fbccf94316ce5e4c781a12fe))
* **tools:** refuse a function over 80 lines ([#183](https://github.com/The-Vibe-Company/openboard/issues/183)) ([1993e0a](https://github.com/The-Vibe-Company/openboard/commit/1993e0ad3d2101011cd26950f7df8936e8e08a70))
* **tools:** refuse a package manifest that disagrees with its imports ([#182](https://github.com/The-Vibe-Company/openboard/issues/182)) ([7a09fe9](https://github.com/The-Vibe-Company/openboard/commit/7a09fe9f02435978321bb3d7d203550092e3d69e))
* **tools:** refuse a provider import outside its registry ([#200](https://github.com/The-Vibe-Company/openboard/issues/200)) ([bf84600](https://github.com/The-Vibe-Company/openboard/commit/bf846005d7b2ff3695aab3b9e46b29c61a2a80b8))
* **tools:** refuse a relative import into another workspace ([#190](https://github.com/The-Vibe-Company/openboard/issues/190)) ([e0b55fd](https://github.com/The-Vibe-Company/openboard/commit/e0b55fd47f3d16257103f60d75e295803f5043b5))
* **tools:** refuse a stale generated file ([#219](https://github.com/The-Vibe-Company/openboard/issues/219)) ([94b9878](https://github.com/The-Vibe-Company/openboard/commit/94b9878e795622103ee6f325f443426b2ca70e21))
* **tools:** refuse a ticket claim whose writes overlap a claimed ticket ([#172](https://github.com/The-Vibe-Company/openboard/issues/172)) ([97c9a54](https://github.com/The-Vibe-Company/openboard/commit/97c9a5484f29e2749c786cc22552c3c21eb43774))
* **tools:** refuse an AGENTS.md over its byte budget ([#177](https://github.com/The-Vibe-Company/openboard/issues/177)) ([1a2bc26](https://github.com/The-Vibe-Company/openboard/commit/1a2bc26f3c032790f9a4cf16f965481d728a8c64))
* **tools:** refuse an import the allow-list graph forbids ([#178](https://github.com/The-Vibe-Company/openboard/issues/178)) ([d2647a3](https://github.com/The-Vibe-Company/openboard/commit/d2647a37677b24d559a8ae78c5b13bc91f533a48))
* **tools:** refuse driver-sql outside the two drivers ([#216](https://github.com/The-Vibe-Company/openboard/issues/216)) ([51a51c1](https://github.com/The-Vibe-Company/openboard/commit/51a51c1fe26325f42a6e1cb67312bf525cfcfba0))
* **tools:** refuse integration names in packages and apps ([#185](https://github.com/The-Vibe-Company/openboard/issues/185)) ([ce58d6c](https://github.com/The-Vibe-Company/openboard/commit/ce58d6c658a79c8229b843e5bb990d8a4b2d8666))
* **tools:** refuse migrations with unmapped SQLite types ([#231](https://github.com/The-Vibe-Company/openboard/issues/231)) ([b8dea78](https://github.com/The-Vibe-Company/openboard/commit/b8dea787d710804d264f14daa731df7ea86bb1d5))
* **tools:** restrict console output to the logger and CLI output module ([#174](https://github.com/The-Vibe-Company/openboard/issues/174)) ([377a18f](https://github.com/The-Vibe-Company/openboard/commit/377a18f15d725837b3955cd7f6825f2897f6be39))
* **tools:** run conformance on Postgres ([#549](https://github.com/The-Vibe-Company/openboard/issues/549)) ([3a53187](https://github.com/The-Vibe-Company/openboard/commit/3a531877400955f9dcc0f5c410a986797ff16ca2))
* **tools:** run local conformance as a direct connection ([#238](https://github.com/The-Vibe-Company/openboard/issues/238)) ([f14a8a0](https://github.com/The-Vibe-Company/openboard/commit/f14a8a004e7632c3a71832ea9df2139952680051))
* **tools:** run the Postgres suites with bun run verify:pg ([#188](https://github.com/The-Vibe-Company/openboard/issues/188)) ([9de4142](https://github.com/The-Vibe-Company/openboard/commit/9de414272d3ae63de6767444f1f9db3d859f2039))
* **tools:** verify delivery through staging rolls ([#676](https://github.com/The-Vibe-Company/openboard/issues/676)) ([f109140](https://github.com/The-Vibe-Company/openboard/commit/f1091409749d5430416c47cd8bdb2fd1d4be67d2))
* **web:** add tabbed organization settings ([#808](https://github.com/The-Vibe-Company/openboard/issues/808)) ([c6e9c9c](https://github.com/The-Vibe-Company/openboard/commit/c6e9c9c11ed18f0423eb1fce134b912dac7696b2))
* **web:** approve a terminal sign-in on device ([#687](https://github.com/The-Vibe-Company/openboard/issues/687)) ([0e3587e](https://github.com/The-Vibe-Company/openboard/commit/0e3587e1857d6f4fffe1da2e9d5e4033a5d4b820))
* **web:** browse board channels and latest threads ([#679](https://github.com/The-Vibe-Company/openboard/issues/679)) ([7fc85db](https://github.com/The-Vibe-Company/openboard/commit/7fc85dbcdba5d59495556b929b3b2616d5e87a69))
* **web:** check phone layouts and dark mode ([#831](https://github.com/The-Vibe-Company/openboard/issues/831)) ([bcf6120](https://github.com/The-Vibe-Company/openboard/commit/bcf61204bcc66b956598ee51833a1a908dc97466))
* **web:** create a connection from board settings ([#680](https://github.com/The-Vibe-Company/openboard/issues/680)) ([1716e6e](https://github.com/The-Vibe-Company/openboard/commit/1716e6ea1dfc49bcb871f201ba8a5413458b3148))
* **web:** create an organization after sign-up ([#682](https://github.com/The-Vibe-Company/openboard/issues/682)) ([42c9af1](https://github.com/The-Vibe-Company/openboard/commit/42c9af1700d5ab9c4df21c6ee0ab7204bdd53a2b))
* **web:** create boards from organization settings ([#677](https://github.com/The-Vibe-Company/openboard/issues/677)) ([e233f95](https://github.com/The-Vibe-Company/openboard/commit/e233f956bdae8445cc777f4f78fcf7876442e9ee))
* **web:** edit grants in board settings ([#681](https://github.com/The-Vibe-Company/openboard/issues/681)) ([bb83e98](https://github.com/The-Vibe-Company/openboard/commit/bb83e986eef00554a8d116c6843e01230230ca30))
* **web:** give the front the Geist look ([#802](https://github.com/The-Vibe-Company/openboard/issues/802)) ([4368eb4](https://github.com/The-Vibe-Company/openboard/commit/4368eb47b2d0d0b5aeb1572862a41b2b762d8b24))
* **web:** invite members from organization settings ([#699](https://github.com/The-Vibe-Company/openboard/issues/699)) ([7c4efa4](https://github.com/The-Vibe-Company/openboard/commit/7c4efa489d7c5ff7d30230f26c0997eadd228279))
* **web:** join an organization from an invitation link ([#686](https://github.com/The-Vibe-Company/openboard/issues/686)) ([3e3f567](https://github.com/The-Vibe-Company/openboard/commit/3e3f56777449d83131dea897e5b72aaf96b89c03))
* **web:** live task updates, attachment previews, task details, and avatar fallback ([#901](https://github.com/The-Vibe-Company/openboard/issues/901)) ([3b00bd2](https://github.com/The-Vibe-Company/openboard/commit/3b00bd2ccc9e19e65fba55df6dd9be5cd2c6ac54))
* **web:** make thread messages and task states readable ([#807](https://github.com/The-Vibe-Company/openboard/issues/807)) ([91a213b](https://github.com/The-Vibe-Company/openboard/commit/91a213b3ec32d4824bc0b8db2415d45888616b51))
* **web:** manage sessions and personal tokens from account ([#683](https://github.com/The-Vibe-Company/openboard/issues/683)) ([cb897a2](https://github.com/The-Vibe-Company/openboard/commit/cb897a21a79dd2d68bca205a3f0a3324428e954e))
* **web:** manage webhooks in board settings ([#778](https://github.com/The-Vibe-Company/openboard/issues/778)) ([4476591](https://github.com/The-Vibe-Company/openboard/commit/447659184900f2400da6f5dda407cb5f22e5450b))
* **web:** move around the board app shell ([#812](https://github.com/The-Vibe-Company/openboard/issues/812)) ([3a2ac49](https://github.com/The-Vibe-Company/openboard/commit/3a2ac49c7ae4888ba09126567c76eeea78f73401))
* **web:** native-grade mobile responsiveness across every board view ([#919](https://github.com/The-Vibe-Company/openboard/issues/919)) ([a53b6d2](https://github.com/The-Vibe-Company/openboard/commit/a53b6d2e630e1883d903dc343a079490cb088c4f))
* **web:** open a thread ([#696](https://github.com/The-Vibe-Company/openboard/issues/696)) ([6dd0331](https://github.com/The-Vibe-Company/openboard/commit/6dd03318315db714c23c09c9e9db18ee21afb8b0))
* **web:** polish board connection, grant and webhook settings ([#811](https://github.com/The-Vibe-Company/openboard/issues/811)) ([570b5e9](https://github.com/The-Vibe-Company/openboard/commit/570b5e985f858097ca2db5a187d236afe0242ee6))
* **web:** polish channel tasks, live indicator, typography, and composer ([#861](https://github.com/The-Vibe-Company/openboard/issues/861)) ([6d6c81b](https://github.com/The-Vibe-Company/openboard/commit/6d6c81b1ce140f2ad3f0495f0362bf9d0503afe9))
* **web:** polish sign-in and onboarding pages ([#806](https://github.com/The-Vibe-Company/openboard/issues/806)) ([c771dd4](https://github.com/The-Vibe-Company/openboard/commit/c771dd4108a6b5f97979417aab6b6f580bd1c163))
* **web:** post a new thread from the channel page ([#697](https://github.com/The-Vibe-Company/openboard/issues/697)) ([22e86b6](https://github.com/The-Vibe-Company/openboard/commit/22e86b628f0d5fcb00c5ad781149c440f9b39a2c))
* **web:** read a channel as a clean thread list ([#809](https://github.com/The-Vibe-Company/openboard/issues/809)) ([a3fc5a2](https://github.com/The-Vibe-Company/openboard/commit/a3fc5a2e5403b203748552809b1057eec5a37948))
* **web:** render message Markdown safely ([#703](https://github.com/The-Vibe-Company/openboard/issues/703)) ([08085ae](https://github.com/The-Vibe-Company/openboard/commit/08085ae83dc5bd7eb7be57f62b3e6f07cc2cc924))
* **web:** reply from the thread page ([#715](https://github.com/The-Vibe-Company/openboard/issues/715)) ([cc61c10](https://github.com/The-Vibe-Company/openboard/commit/cc61c10cf895894a3236173397f248c6e752d150))
* **web:** revoke a connection from board settings ([#700](https://github.com/The-Vibe-Company/openboard/issues/700)) ([f192071](https://github.com/The-Vibe-Company/openboard/commit/f192071fd580a04c0bd124b5ab7f58f3c8163da1))
* **web:** scroll long channels smoothly ([#711](https://github.com/The-Vibe-Company/openboard/issues/711)) ([4845428](https://github.com/The-Vibe-Company/openboard/commit/48454284f14fe2bfe5c04a2fcfb72e9c889700df))
* **web:** serve the browser shell from the binary ([#669](https://github.com/The-Vibe-Company/openboard/issues/669)) ([38b961d](https://github.com/The-Vibe-Company/openboard/commit/38b961daf4c1b9c239a76a58e19d3b18a2919f6f))
* **web:** show account sessions and tokens as cards ([#823](https://github.com/The-Vibe-Company/openboard/issues/823)) ([1a0411e](https://github.com/The-Vibe-Company/openboard/commit/1a0411e6516f79c9107e22e9df6c5385a2f6161c))
* **web:** show channel tasks and thread task state ([#719](https://github.com/The-Vibe-Company/openboard/issues/719)) ([e469720](https://github.com/The-Vibe-Company/openboard/commit/e469720e9f1e2c886ed29e644dc5b9c44729e040))
* **web:** show how to post in an empty channel ([#694](https://github.com/The-Vibe-Company/openboard/issues/694)) ([7d12ebd](https://github.com/The-Vibe-Company/openboard/commit/7d12ebdaa6dbe99aa9897fb064f0cb719f3edd0b))
* **web:** show new messages live ([#704](https://github.com/The-Vibe-Company/openboard/issues/704)) ([59cedb6](https://github.com/The-Vibe-Company/openboard/commit/59cedb66aa20a251a8aca469512571a886133528))
* **web:** show reconnecting during a deploy ([#718](https://github.com/The-Vibe-Company/openboard/issues/718)) ([643922b](https://github.com/The-Vibe-Company/openboard/commit/643922bb2e3ad89fa239ad0377d59fb3fc779616))
* **web:** show structured blocks as fields ([#870](https://github.com/The-Vibe-Company/openboard/issues/870)) ([69d6c46](https://github.com/The-Vibe-Company/openboard/commit/69d6c463ce8e5a5be100b244bdc22f8869bc8356))
* **web:** sign in from /signin ([#674](https://github.com/The-Vibe-Company/openboard/issues/674)) ([0cd5632](https://github.com/The-Vibe-Company/openboard/commit/0cd5632295ab00a00eddb48fd5689cae055e4bcd))
* **web:** web command center & full CLI/MCP parity ([#918](https://github.com/The-Vibe-Company/openboard/issues/918)) ([bbaa5e5](https://github.com/The-Vibe-Company/openboard/commit/bbaa5e5682abfe781e9256bf0b0655b225658e42))


### Bug Fixes

* **app:** write local mode JSON logs to stderr so stdout starts with BOARD_URL ([#917](https://github.com/The-Vibe-Company/openboard/issues/917)) ([8773d91](https://github.com/The-Vibe-Company/openboard/commit/8773d91577688b8baad58a11aec896763dfa38e0))
* **bench:** hold the SSE fan-out latency in the nightly bench ([#747](https://github.com/The-Vibe-Company/openboard/issues/747)) ([2ed4571](https://github.com/The-Vibe-Company/openboard/commit/2ed4571540bb687cd4b62db402b1eb6ce920b6fd))
* **bench:** set local post and reply p99 from CI ([#819](https://github.com/The-Vibe-Company/openboard/issues/819)) ([c3ca6d1](https://github.com/The-Vibe-Company/openboard/commit/c3ca6d1cd2f4393da11b782ce7af2c65c299b11e))
* **bench:** set local task create and claim p99 from CI ([#721](https://github.com/The-Vibe-Company/openboard/issues/721)) ([430f384](https://github.com/The-Vibe-Company/openboard/commit/430f38472914ca9b4035c1f97fd37a60eb6f5e66))
* **bench:** warm the SSE tails and report the quietest of three rounds ([#702](https://github.com/The-Vibe-Company/openboard/issues/702)) ([1174a30](https://github.com/The-Vibe-Company/openboard/commit/1174a30c4d1de72069f12071989c230b9f5ed558))
* **ci:** bind the test Postgres below the ephemeral port range ([#801](https://github.com/The-Vibe-Company/openboard/issues/801)) ([9f000ae](https://github.com/The-Vibe-Company/openboard/commit/9f000ae3f067be1f9aff1ed36ab9a597136bb38b))
* **ci:** eliminate test flakes, release-please gen:check failure, and workflow gaps ([#920](https://github.com/The-Vibe-Company/openboard/issues/920)) ([658bc68](https://github.com/The-Vibe-Company/openboard/commit/658bc686afb6f3a62989fc73f438d41e6e64e52c))
* **ci:** enforce the PR size limit in Verify ([#732](https://github.com/The-Vibe-Company/openboard/issues/732)) ([7b15e2b](https://github.com/The-Vibe-Company/openboard/commit/7b15e2bd50b20a3a2061c832fc50dbf327a2b21a))
* **ci:** give the Postgres jobs 10 minutes ([#842](https://github.com/The-Vibe-Company/openboard/issues/842)) ([1194e66](https://github.com/The-Vibe-Company/openboard/commit/1194e665a5947d0b90f4be7a014b9f5ee4320f09))
* **cli:** narrow ob wait's event to one with a message ([#547](https://github.com/The-Vibe-Company/openboard/issues/547)) ([f8dc794](https://github.com/The-Vibe-Company/openboard/commit/f8dc79484a2d8caaf4e458aa9583b57edbe68210))
* **conformance:** refuse lost recorded checks ([#176](https://github.com/The-Vibe-Company/openboard/issues/176)) ([0c5363e](https://github.com/The-Vibe-Company/openboard/commit/0c5363efa13105332b6a22cd41238768598a7f97))
* **core:** honor request caps in everyone grant checks ([#800](https://github.com/The-Vibe-Company/openboard/issues/800)) ([b1d9bca](https://github.com/The-Vibe-Company/openboard/commit/b1d9bca9beb7c8ed977f0c38a3ecb62a1e9f4359))
* **core:** keep grant permissions as written ([#653](https://github.com/The-Vibe-Company/openboard/issues/653)) ([90099f2](https://github.com/The-Vibe-Company/openboard/commit/90099f2640fcb0d5b713dd7a6e7dc770d8ea9c59))
* **core:** refuse attachment names that would download as dotfiles ([#881](https://github.com/The-Vibe-Company/openboard/issues/881)) ([bd38dd8](https://github.com/The-Vibe-Company/openboard/commit/bd38dd8b8a8912ef76268059a5d7c1d5c945935b))
* **core:** refuse canceled task prerequisites ([#816](https://github.com/The-Vibe-Company/openboard/issues/816)) ([b644d05](https://github.com/The-Vibe-Company/openboard/commit/b644d05444aa79f36756b5d2dfeee342b35bf06e))
* **core:** refuse sync entries in watcher registrations ([#701](https://github.com/The-Vibe-Company/openboard/issues/701)) ([ee71122](https://github.com/The-Vibe-Company/openboard/commit/ee71122c6608b0d9bdb57fb97048f11ea1d69122))
* **core:** refuse sync targets on posts ([#667](https://github.com/The-Vibe-Company/openboard/issues/667)) ([0d85244](https://github.com/The-Vibe-Company/openboard/commit/0d85244913652bbeeaed53c693c95f99ba147d19))
* **core:** start a message at revision 1, as upstream ([#550](https://github.com/The-Vibe-Company/openboard/issues/550)) ([225af44](https://github.com/The-Vibe-Company/openboard/commit/225af448e4ca2ac52d2359502c741f8a9ad91ce5))
* **driver-postgres:** catch up tails after reconnect ([#624](https://github.com/The-Vibe-Company/openboard/issues/624)) ([a8b67f1](https://github.com/The-Vibe-Company/openboard/commit/a8b67f1f7c8df5a683a35ea371e97cf2c35190a8))
* **driver-postgres:** recover missed tail notifications ([#619](https://github.com/The-Vibe-Company/openboard/issues/619)) ([b476ec8](https://github.com/The-Vibe-Company/openboard/commit/b476ec85de96d2623870c2cb5e72794c3acf1710))
* **driver-postgres:** skip redundant local tail reads ([#639](https://github.com/The-Vibe-Company/openboard/issues/639)) ([7566b04](https://github.com/The-Vibe-Company/openboard/commit/7566b04c6d0c9c3c598b69a0107ebb679d5b6d80))
* **postgres:** batch webhook due metrics ([#932](https://github.com/The-Vibe-Company/openboard/issues/932)) ([cf3826b](https://github.com/The-Vibe-Company/openboard/commit/cf3826bf72323ddca9879054072b18546a92524b))
* **postgres:** bound webhook lane lookups ([#930](https://github.com/The-Vibe-Company/openboard/issues/930)) ([f0dae61](https://github.com/The-Vibe-Company/openboard/commit/f0dae611fce0335ad7bfb465d427ca6ef0e01b77))
* **release:** configure Railway production topology ([#926](https://github.com/The-Vibe-Company/openboard/issues/926)) ([d523f4f](https://github.com/The-Vibe-Company/openboard/commit/d523f4ff8c633493ba73cb922c1427113857d8cf))
* **sdk:** back off exponentially with jitter when a tail reconnects ([#609](https://github.com/The-Vibe-Company/openboard/issues/609)) ([f4a3ad1](https://github.com/The-Vibe-Company/openboard/commit/f4a3ad1313ce323fe9716df0a447b3a5ed41106e))
* **server:** answer 405 to GET and DELETE on the MCP endpoint ([#850](https://github.com/The-Vibe-Company/openboard/issues/850)) ([bd8f890](https://github.com/The-Vibe-Company/openboard/commit/bd8f890b42259361b66e418290f9e526392921bd))
* **server:** enforce request narrowing on grant changes ([#782](https://github.com/The-Vibe-Company/openboard/issues/782)) ([7bfccda](https://github.com/The-Vibe-Company/openboard/commit/7bfccda4b5eb06c34b76422f94cbaf4e902d944d))
* **server:** enforce the connection secret board boundary ([#337](https://github.com/The-Vibe-Company/openboard/issues/337)) ([94ed970](https://github.com/The-Vibe-Company/openboard/commit/94ed9705bf9ef89f79382295256c05ac16c2c358))
* **server:** fence writes by lost task claims ([#767](https://github.com/The-Vibe-Company/openboard/issues/767)) ([66a7e8e](https://github.com/The-Vibe-Company/openboard/commit/66a7e8e8988aa61bec0555c8de258c7415251f97))
* **server:** harden timeouts, body limits, cache headers, logging, and shutdown ([#921](https://github.com/The-Vibe-Company/openboard/issues/921)) ([e237ebb](https://github.com/The-Vibe-Company/openboard/commit/e237ebbce5e0c8ed744fdf3f29528c73cb132a83))
* **server:** hide unreadable task prerequisites ([#871](https://github.com/The-Vibe-Company/openboard/issues/871)) ([5150307](https://github.com/The-Vibe-Company/openboard/commit/51503071a8c322d981aa12c21ae340941299cb08))
* **server:** keep subscribeEvents synchronous on the deferred Postgres test store ([#479](https://github.com/The-Vibe-Company/openboard/issues/479)) ([73dac31](https://github.com/The-Vibe-Company/openboard/commit/73dac31b3d3c6bfb23bb542e24ebd58f7c577dfb))
* **server:** pin OIDC DNS and cancel auth waits ([#927](https://github.com/The-Vibe-Company/openboard/issues/927)) ([85a23a8](https://github.com/The-Vibe-Company/openboard/commit/85a23a84e705a89162964edfdb19327d16fda235))
* **server:** recheck webhook creator access before delivery ([#836](https://github.com/The-Vibe-Company/openboard/issues/836)) ([ae84b21](https://github.com/The-Vibe-Company/openboard/commit/ae84b2136499fedfa8cebe13d1a97132a42ff0c2))
* **server:** refuse a taken organization slug ([#298](https://github.com/The-Vibe-Company/openboard/issues/298)) ([e5ac968](https://github.com/The-Vibe-Company/openboard/commit/e5ac968904b63fdfce3a160f54a50fe38a895788))
* **server:** refuse claimed tokens on configuration routes ([#288](https://github.com/The-Vibe-Company/openboard/issues/288)) ([a29a3c1](https://github.com/The-Vibe-Company/openboard/commit/a29a3c1335a7659bededac8df3f9b2ba81d43f54))
* **server:** refuse every x-board-profile RFC 8941 cannot hold ([#290](https://github.com/The-Vibe-Company/openboard/issues/290)) ([cc0bb9b](https://github.com/The-Vibe-Company/openboard/commit/cc0bb9b756be1768b5296db368add84f8cd427c0))
* **server:** refuse invalid message cursors ([#230](https://github.com/The-Vibe-Company/openboard/issues/230)) ([1b52bf3](https://github.com/The-Vibe-Company/openboard/commit/1b52bf30050e191f889aec923b1265089542f26f))
* **server:** refuse malformed board scope headers ([#763](https://github.com/The-Vibe-Company/openboard/issues/763)) ([e3fa8e8](https://github.com/The-Vibe-Company/openboard/commit/e3fa8e8b9600cbcc100100e4bedc961105673a89))
* **server:** refuse unsafe webhook targets ([#784](https://github.com/The-Vibe-Company/openboard/issues/784)) ([a8a9122](https://github.com/The-Vibe-Company/openboard/commit/a8a9122c99e10f84f77e9d7bbc7046a9b0eab456))
* **server:** refuse watcher operations for narrowed callers ([#762](https://github.com/The-Vibe-Company/openboard/issues/762)) ([af2645e](https://github.com/The-Vibe-Company/openboard/commit/af2645e90227c599a858e6dc5836d9e58c7591c6))
* **server:** reject invalid task batches atomically ([#851](https://github.com/The-Vibe-Company/openboard/issues/851)) ([28454c1](https://github.com/The-Vibe-Company/openboard/commit/28454c1d72e612cb5bf968fc4f6d1c37b88d31b6))
* **server:** return 422 for unresolved inbound threads ([#844](https://github.com/The-Vibe-Company/openboard/issues/844)) ([51f9cb5](https://github.com/The-Vibe-Company/openboard/commit/51f9cb5fe5f5a222cecd46d36442f0d72ae30b03))
* **server:** return 501 for watcher wake targets ([#693](https://github.com/The-Vibe-Company/openboard/issues/693)) ([138818f](https://github.com/The-Vibe-Company/openboard/commit/138818fbbc5b20afb6298994fea0f03e01523d18))
* **server:** return invalid_channel for malformed channel input ([#738](https://github.com/The-Vibe-Company/openboard/issues/738)) ([50202a9](https://github.com/The-Vibe-Company/openboard/commit/50202a99d93ab9a5a8d1810bfdbfe3546dabd55d))
* **server:** send overdue schedules once after downtime ([#910](https://github.com/The-Vibe-Company/openboard/issues/910)) ([f786724](https://github.com/The-Vibe-Company/openboard/commit/f78672448efc60eb421b6fe0422ec5dec5ae3a17))
* **tasks:** accept lease when creating a task with claim ([#895](https://github.com/The-Vibe-Company/openboard/issues/895)) ([d1487e1](https://github.com/The-Vibe-Company/openboard/commit/d1487e1ac6f46d195db31176fd7392b6ee0dc412))
* **test:** annotate the isolation suite's operation lists ([#781](https://github.com/The-Vibe-Company/openboard/issues/781)) ([de5cae9](https://github.com/The-Vibe-Company/openboard/commit/de5cae924e8a7a0ff9dbd2a0704ca910af5172a6))
* **tools:** define Railway staging settings in deploy script ([#664](https://github.com/The-Vibe-Company/openboard/issues/664)) ([64cbcb9](https://github.com/The-Vibe-Company/openboard/commit/64cbcb91934b51d1ec59c3c4f671306720db9b9a))
* **tools:** drop VOLUME from the image so Railway accepts it ([#657](https://github.com/The-Vibe-Company/openboard/issues/657)) ([5648cd8](https://github.com/The-Vibe-Company/openboard/commit/5648cd8c4443c262a9df5ef626ac491d08f14522))
* **tools:** give bench p99 a 1 ms noise floor ([#331](https://github.com/The-Vibe-Company/openboard/issues/331)) ([1c72bff](https://github.com/The-Vibe-Company/openboard/commit/1c72bff90a68a7f02958e467cc7f8bfbbbaee88c))
* **tools:** ignore sub-millisecond bench jitter under 0.5 ms ([#239](https://github.com/The-Vibe-Company/openboard/issues/239)) ([d00eb48](https://github.com/The-Vibe-Company/openboard/commit/d00eb48a8e9b29c694d24d2e5d228749bfe3b30a))
* **tools:** ignore the replica a staging deploy replaced ([#671](https://github.com/The-Vibe-Company/openboard/issues/671)) ([1f15ae4](https://github.com/The-Vibe-Company/openboard/commit/1f15ae4e1972d19ec5d3f50ad092a2ef19650e92))
* **tools:** set the SSE fan-out budget from CI's measurements ([#638](https://github.com/The-Vibe-Company/openboard/issues/638)) ([29b24b3](https://github.com/The-Vibe-Company/openboard/commit/29b24b3cb3a7b6f75c61546bfcaaa1ca5ca907e6))
* **tools:** show the conformance kit's crash instead of a JSON parse error ([#405](https://github.com/The-Vibe-Company/openboard/issues/405)) ([9a9a669](https://github.com/The-Vibe-Company/openboard/commit/9a9a6691180d3dc96e0f022099a77e0f045cd53d))
* **web:** live SSE for reactions/filters/agents, state resets, and validation ([#923](https://github.com/The-Vibe-Company/openboard/issues/923)) ([5072565](https://github.com/The-Vibe-Company/openboard/commit/5072565416ee858b2e50f17f38ebf5eac9680865))
* **web:** SDK file uploads, debounced keyboard CommandPalette, and a11y fixes ([#922](https://github.com/The-Vibe-Company/openboard/issues/922)) ([ffe6ff8](https://github.com/The-Vibe-Company/openboard/commit/ffe6ff85c43f5e3f9df83ea3c291600f915ab1c6))


### Performance Improvements

* **driver-sql:** index sending webhook deliveries to eliminate O(N^2) dispatch scan ([#902](https://github.com/The-Vibe-Company/openboard/issues/902)) ([1a6d582](https://github.com/The-Vibe-Company/openboard/commit/1a6d582ba7f057a1f47824f9334e4277a9cffa0a))
* **driver-sql:** reduce task lifecycle database round trips ([#736](https://github.com/The-Vibe-Company/openboard/issues/736)) ([53878ed](https://github.com/The-Vibe-Company/openboard/commit/53878ede06cc6d684b6e1fbc823e51bb02d6e143))
* **web:** split routes and fix mobile board behavior ([#924](https://github.com/The-Vibe-Company/openboard/issues/924)) ([6538fd8](https://github.com/The-Vibe-Company/openboard/commit/6538fd86e89ff1e197b087ee3a2f5a5ebe3c6f8f))
