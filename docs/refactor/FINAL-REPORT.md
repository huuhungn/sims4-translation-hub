# Refactor program: final report (W10-01)

Run on 2026-12-31. Code under test: main `1fc336b4743df6d6425248bb79ece82d90758358`, which has the same application code
as the live hub (`8f79aa82`, gate D6; the only later commit is a docs PR). "Before" is the tag `refactor-base`
(`c85ffa18`). Main got six pull requests from outside the program during the run (#345 to #350, `9d84990d`, CI green);
they are not part of this report.

**Result.** The refactor changed no exported byte, and every approved row that differs from the start of the program has
a `translation_versions` row. Every point of the "Done definition" was checked and holds, with two gaps: the in-game
smoke has no separate record from Better Exceptions, and one PR body (#227) has no line for its runtime verify target.
The "Done definition" table has the evidence.

**Update after D7** (2026-12-31). Phase 11 is merged and live with D7 (`d31ddf8e`). The two points that were open when
this report was written, the smoke and the time limit of `npm test`, are settled by the orchestrator's ruling of
2026-12-31 (comment 8256863507 in #98). Steps 1 to 4 below describe the state at D6 and were not run again.

## Open items

| Item | State |
|---|---|
| In-game smoke on the home PC (step 5) | Accepted with one gap. D6 went live at 15:21 local on 2026-12-31. The hub exported R16z8gi at 15:28 and R16z8gj to R16z8gm from 17:56 to 18:33 with the D6 code (R16z8gm: 113 tables, 0 missing, 0 text mismatches). On the home PC the translation session played and read these on screen the same afternoon: calendar, holiday and social event planners, getaway, Batuu, Selvadorada, options, lessons and the Gallery. The faults found were wording, not encoding, tokens or raw keys. Gap: no separate record that Better Exceptions reported nothing new, and no screenshots are attached here. The export is byte-identical before and after the refactor (step 3), so this does not hold the program. |
| `npm test` time limit | Settled: the limit is now 90 s in CI (#353). It was 30 s, set for the smaller suite of Phase 0. At the time of this report 498 tests took 38 to 68 s in the last six CI runs on main and 51 s on the loaded PC. No test was removed or weakened. |
| `refactor-baseline` type errors | Settled after D7: #351 fixed the last two, see [`typecheck-baseline.md`](typecheck-baseline.md). |
| `semantic_translation_memory` | 229 of the 167,546 rows have no semantic memory row (3 at the start). Not a regression of the refactor: when an English source changes, the handler in `services/dictionary.service.ts` keeps an approved row approved but removes its semantic memory, and nothing indexes it again; the code is the same at `refactor-base`. A read-only count on live during the review of #352 found 225 of these rows with a `translation.source_changed` audit row of 2026-12-18; the other 3 are long licence texts. This table is no input of the export and no part of the approved checksum. Repair (the existing backfill route) and handler: #354. |
| Pin of the base dump (last part of step 6) | Not needed any more: W10-01 and all of Phase 11 are merged and D7 is verified. The `.pin` file was deleted after D7; the dump `Sims4Hub_PreDeploy_2026-12-16_v2.dump` is still there and now rotates like any other: the next full dump with a restore check removes it (`-KeepTotal 2`). To repeat `MCP-CHECK` or `NET-CHECK` later, pin it again before that. |

## Step 1: full test run

| Check | Result |
|---|---|
| `tsc --noEmit`, `tsc -p tsconfig.scripts.json`, MCP `tsc` (both configs) | exit 0 |
| `eslint . --max-warnings 0` (layer rules are errors, no allowlist file) | exit 0 |
| `npm test` | 498 of 498 |
| MCP server tests (45 tools, both `tools-list` snapshots) | 6 of 6 |
| `npm run test:db` on TEST | 306 of 306 (a first start failed because the TEST stack was not up yet) |
| `madge --circular` | 0 cycles |
| `npm run build` | exit 0 |
| `npm ls @langchain/...` | empty |
| CI on main at `1fc336b4` (run 52930957007) | changes, checks, build and db green |
| `MCP-CHECK` on the pinned SCRATCH | no shape difference, 44 routes |
| `NET-CHECK` on a second copy | workspace, prompts and ai-tasks equal the baseline |
| `RAG-QUALITY` on SCRATCH with the final dump | exit 0, recall 1 |
| `knip` (informational) | 10 unused exports, 108 unused exported types, 1 duplicate export; no unused file or dependency |

## Step 2: final dump

- `D:\dev-cold\Sims4Hub_FinalVerify_2026-12-31_v1.dump`, 9,732,859,134 bytes, sha256
  `b63bc089880b41436d7a59d6263b129bc5e7b7212a704ca43222f6776b89f0bb`; `-VerifyRestore` passed; baseline next to it.
- Live inside the freeze, and again after web started: approved 167,546 (no other status), md5
  `e91c5dde508e9a2ab372c62055284e94`; `translation_versions` 1,397,799, max id 1,397,956;
  `semantic_translation_memory` 167,317; 43 migration rows.
- The hub was down from 09:38Z to 10:48Z. `sims4-init-db` has not started since 2026-12-14T03:27:13Z.

## Step 3: export compare

Three runs on SCRATCH, one after the other, each with the same requests to `/api/workspace/export` as the workspace page
sends them:

- **A**: code `refactor-base`, pinned dump of 2026-12-16, not migrated.
- **B**: code `1fc336b4`, the same data, migrated.
- **C**: code `1fc336b4`, the final dump.

Projects with approved rows: "The Sims 4 Core" (113 packs, 167,228 rows) and "Sims 4 Community Library" (one mod file, 318
rows). Every run saved 114 full tables, one bundle of the 113 packs and one mod override; all 348 answers were 200.

```
POST /api/auth/login                                          (scratch admin from .env.scratch)
GET  /api/workspace/export?file_id=<id>&format=stbl           (114 times)
GET  /api/workspace/export?file_ids=<113 ids>&format=package
POST /api/workspace/export   file_id=<id>, mod=@sims4communitylib.package
```

**A and B.** 74 of 114 tables are byte-identical. The other 40 differ in 2,837 strings, all from one recorded change
outside the program: #239 (tracking issue, comment 8050135033) writes pronoun tokens as gender branches and puts no-break
spaces into the pronoun entries at export time. To prove that nothing else differs, each A file was read, only
`writePronounsAsBranches` was applied to its strings, and the file was written again: the result equals B byte for byte
for 114 of 114 tables, the bundle and the mod override. So A = B for the refactor itself.
The preflight warnings of the bundle fell from 49 to 8; at least part of that is #180, which is outside the program too.

**B and C.** 88,790 strings differ.

- Every one of them belongs to a row whose text changed in the database, and each such row has a new
  `translation_versions` row (next section).
- One string of the 88,790 is gone in C: key `0x3262CB21` in `base-game`. Its approved row still exists; the translation
  session set its source to `missing` on purpose, because the pack `sp13` uses the same key for another text and the game
  looks a string up by key alone (#284). The `sp13` text is in the package. This is a write to `lot51_string_sources`,
  so it has no version or audit row; it is the only difference of that kind.
- Two rows changed in the database and export the same text as before: the pronoun token and its branch form give the same
  bytes since #239.
- The C bundle is byte-identical to the package that the release exporter wrote on the same day (R16z8gi, sha256
  `c36b5c7e60771154...`). It can be used for the in-game smoke.

The two compare scripts, the export loop and the SQL of step 4 are in the tracking issue (comment 8252447557). The saved
exports A, B and C are in `D:\dev-cold\sims4-refactor-W10-01-exports`, with a `sha.txt` in each folder; the compare was
run again on that copy with the same result.

## Step 4: approved data

The checksum differs from the W0-06 baseline because the owner's translation sessions kept editing. The trace, computed
on the restored final dump:

| Check | Result |
|---|---|
| Rows whose version and text equal their last `translation_versions` row | 167,546 of 167,546 |
| Checksum of 2026-12-14 (W0-06) rebuilt from `translation_versions` up to id 1,243,249 | `e2c17e1b1f2d21ffc087de721268191b`, equal to the recorded one |
| Checksum of 2026-12-16 (D2) rebuilt up to id 1,260,453 | `a7106a19cea6fdbae57b733a07a58cf9`, equal to the recorded one |
| Rows added or removed since 2026-12-16 | 0 and 0 |
| Rows changed since 2026-12-16 | 89,177 (88,792 with another text), each with new version rows |
| Version number went up by exactly the count of new version rows | 89,177 of 89,177 |
| Rows with another status, key or file | 0 |

The two rebuilt checksums prove that the version history matches the data up to D2. They say nothing about later writes;
those are covered by the first and the sixth row: every current text and version equals its last version row, and every
version number rose by exactly the count of new version rows. All 167,546 rows are `approved` in both dumps.

## Done definition

| Point | State |
|---|---|
| Every wave `merged` or `skipped`, every gate `deployed` | yes, D1 to D7 |
| CI on main | green; `npm test` is under the 90 s limit (#353); `tests/db/fresh-replay-known-gaps.json` has 0 entries |
| `refactor-baseline` entries, text asserts | 2 entries (#351); 1,582 text asserts, 1,616 at W0-02a |
| Export goldens since W0-05 | the W0-05 files are unchanged; `expected-export.json` came with W3-04 and changed only with #239 |
| Export compare, approved checksum | yes, traced above |
| `init-db`, `DB-ROLLBACK` | `init-db` never started; the tracking issue records no `DB-ROLLBACK` on live |
| Runtime verify target in every PR body | The bodies of the 177 merged PRs in the status table were scanned and the lines that name the live stack were read. 176 have the line and all name TEST, SCRATCH or none. The exception is #227 (W6-01): it has no such line, it lists local checks and CI only |
| No PR wrote to the four protected tables on live | yes: the tracking issue records the same approved checksum before and after D1 to D7, W4-05 and W8-02; all 137,484 version rows since D2 have the edit source `autosave`, as the edits of the translation sessions do. The hub itself removed the semantic memory rows named under "Open items" |
| Writers of the protected tables | the untouched-writers check is green; W1-07 to W1-12 are merged |
| Sizes | `app/workspace/page.tsx` 1,443 lines; the largest file in `services/*/` is 986 (`ops/full-game-automation.ts`) |
| MCP contract | 45 tools; the only change is the description of the dictionary search tool. Route shapes only gained fields (`lintDismissals`, `totalCapped`) from work outside the program; the two `sourceVariants` lists are empty on the pinned dump (#214) |
| LangChain, Node | no package left; Node 24 in Docker, CI and on the PC |
| `security-fix` waves | all merged |
| Audit findings, security | closed: H1 by W1-02 (#116) and W1-03 (#122), H2 by W1-04 (#107), H3 by W1-06 (#133), W8-03a (#301) and W8-03b (#304) |
| Audit findings, database | closed: H1 by W4-03 (#177), H2 by W4-01 (#167), H3 by W1-05 (#121) and W4-04 (#193), H4 by W1-06 (#133), W8-02 (#263), W8-03a (#301) and W8-14 (#305) |
| Audit findings, ops | closed: F4 by W1-01 (#113) |
| In-game smoke | accepted with one gap, see "Open items" |

## Sha256 of every export

First 16 hex digits. The last two columns count the strings that differ.

| File | A | B | C | A to B | B to C |
|---|---|---|---|---|---|
| base-game.stbl | 618d035fb5a470d8 | c14f26c73690a659 | b5d25f6f78695940 | 386 | 25960 |
| ep01.stbl | 19bc8a45165e4d7a | e043f74a7eba6778 | 85cbf4e1206cd26d | 3 | 2635 |
| ep02.stbl | a4b2173dbcdeb79e | 8aaf4f84983a9818 | cc0ddb909159e4e9 | 5 | 1498 |
| ep03.stbl | ec9087dd3a753e96 | 4f231ef4c25b5f7a | fd610208f207d62d | 18 | 2773 |
| ep04.stbl | a79b4e41282861a2 | 3dc61d7c8e40d504 | ced2616b5c494572 | 15 | 1436 |
| ep05.stbl | a6a97731543c9c0b | befe6d28040734e7 | 8f43992201de10ca | 13 | 1666 |
| ep06.stbl | 24703a767838da9d | 8329c81ef60d152c | 23af743d7b3defe9 | 73 | 2322 |
| ep07.stbl | 8fc20dd0f94dabf9 | 64d998a8fb6263ce | a4549d814f1fb392 | 15 | 1254 |
| ep08.stbl | d0a2cca37f47773a | 814a9c8602f8b98c | 0c959fdf43fc36db | 39 | 2946 |
| ep09.stbl | 3c86e5f5c0506a9c | ac571aa63fdcd41a | 6b4408eaec7065b9 | 4 | 1996 |
| ep10.stbl | 620780fa5189418e | 1fcf2540ef69e2c6 | 8c7dbc7d136465b4 | 11 | 1807 |
| ep11.stbl | 69bd79530e56622a | aafc8bccac4352d0 | 07db37e131487a76 | 5 | 2306 |
| ep12.stbl | b76c15ec1f4e040d | 1c89d9a42ae88cc1 | ff08268b446d0c88 | 4 | 2443 |
| ep13.stbl | 90664c63442405d9 | bf0ddb05fec84170 | cd4f278c7f2f76d7 | 352 | 2693 |
| ep14.stbl | 69dd4552682c6762 | f2da179957723192 | 1e546a31e56fe5df | 152 | 1787 |
| ep15.stbl | e0625ec5cab4c8f0 | 1ae4367c9869186f | cbf07c2703512196 | 128 | 1732 |
| ep16.stbl | ca12e5bbbb59ed32 | d4e3ee4e684d0711 | cfab5678ec9d1373 | 111 | 1931 |
| ep17.stbl | a6f16c51c68eb1b5 | 41eef4d96d49bc2a | 03b848a2de04797b | 364 | 2935 |
| ep18.stbl | 1853ccbc95548bee | dc2baf1959b66268 | b4b82d00f0719df1 | 274 | 1959 |
| ep19.stbl | 9fe3079a0f944b01 | 31e40ee6b7854361 | a86a75a561ddfbf3 | 272 | 1983 |
| ep20.stbl | 3f76b9e9d4f8c2b6 | ae691d411b60d45b | da50584ef4dda819 | 251 | 2658 |
| ep21.stbl | de8607bc3f8066b1 | 141217cebf90b37c | 57d2960388875cce | 258 | 2464 |
| gp01.stbl | 4c387286c9e36040 | 4c387286c9e36040 | 92e6791ebde3519b | 0 | 915 |
| gp02.stbl | 7171c6e72b6238d8 | 3ce03354e370d298 | 2417f377b678447d | 3 | 877 |
| gp03.stbl | f74dd1fe6f737622 | f74dd1fe6f737622 | adbea312fcf3977e | 0 | 627 |
| gp04.stbl | 3a469cdf0605f095 | d2d3e504868b8180 | f2cf323bdd43d258 | 7 | 1049 |
| gp05.stbl | e16da51946bc5fa0 | 5ac47cdc913301db | 8f75a06b4b6d39ce | 12 | 1332 |
| gp06.stbl | 21de3fa33dc8b719 | 0dbfeb003dbb5f45 | 58c930372fd360d1 | 18 | 1397 |
| gp07.stbl | b0e8d83a8d9fc200 | 8da1c5d5e46727ec | 4e2413e639a482de | 1 | 917 |
| gp08.stbl | c7c02f4e11dd027d | c7c02f4e11dd027d | 390e5939588afb58 | 0 | 829 |
| gp09.stbl | 2885abddd7c7477e | 411e0c73e67f7ba9 | 90194ba445ea17a2 | 5 | 2096 |
| gp10.stbl | 914ac638eb873a1f | de974e9e77e8ca66 | ccb2827a31a98b14 | 1 | 736 |
| gp11.stbl | 65ff61874491b0f8 | 4ac730343fb87cd5 | c22c53baef96e4c1 | 1 | 846 |
| gp12.stbl | c99a00ac9871dd6c | 2ec2039d9958982c | a8485192aa5255f2 | 2 | 1325 |
| sims4communitylib.stbl | cbcc324bde3ad826 | d540c41f6ebcb809 | d540c41f6ebcb809 | 2 | 0 |
| sp01.stbl | 3da73642b0e701c7 | 3da73642b0e701c7 | 6f6dee09ffb0d66b | 0 | 73 |
| sp02.stbl | ca9ae030db876a5e | ca9ae030db876a5e | ee850c157be14615 | 0 | 50 |
| sp03.stbl | a481cf83eea57577 | a481cf83eea57577 | 741a0b8bd6793c6c | 0 | 69 |
| sp04.stbl | fff3c7ec819360f2 | fff3c7ec819360f2 | a48050d3e88ed91c | 0 | 139 |
| sp05.stbl | 1904b66db58c4799 | 1904b66db58c4799 | 3f100dd19f217f32 | 0 | 112 |
| sp06.stbl | 3dbc881636e7e086 | e8accb14841a29ac | 211980d97b9768bc | 3 | 163 |
| sp07.stbl | b62fb5f2b50e51f9 | b62fb5f2b50e51f9 | fe2b6d8b74477e1c | 0 | 155 |
| sp08.stbl | 369ed52432cfda18 | 369ed52432cfda18 | ea12eff0a1a79132 | 0 | 115 |
| sp09.stbl | 563438cf3ea96403 | 3197aabc249db3d8 | b9d6ca6ce0ba6d16 | 2 | 182 |
| sp10.stbl | ae4add594e8e8772 | ae4add594e8e8772 | c547a25886c857c4 | 0 | 126 |
| sp11.stbl | 684554cad6ea6784 | f934e2c174d08a10 | d24827596d58453b | 1 | 95 |
| sp12.stbl | 4c30322af9cb10b2 | 4c30322af9cb10b2 | e8849d37de164c2c | 0 | 83 |
| sp13.stbl | c7221901f0f6b14c | c7221901f0f6b14c | 1423ccda5b36be6d | 0 | 165 |
| sp14.stbl | ee95ba2f6b638e53 | ee95ba2f6b638e53 | 0b947d420bab9485 | 0 | 146 |
| sp15.stbl | 31239b54527c8456 | f83be62cb9b5e25c | f46e9b1a867a2241 | 1 | 226 |
| sp16.stbl | 37ae228b2785d391 | 37ae228b2785d391 | bcb4dc06b9749d72 | 0 | 83 |
| sp17.stbl | ab5679bed34c118d | 408324e7bdb99690 | c6f9e48ba1136e0f | 2 | 358 |
| sp18.stbl | 5bf9eca78499122a | 5bf9eca78499122a | ea158cd2f5619bf6 | 0 | 355 |
| sp20.stbl | d0ad506e9f5ebb15 | d0ad506e9f5ebb15 | 7da17e4ee35bb4bf | 0 | 1 |
| sp21.stbl | 224485dacc88d4f4 | 224485dacc88d4f4 | 4b53d466e0fb1f74 | 0 | 17 |
| sp22.stbl | 6836381ca06ef10c | 38d14ff902dec2b3 | f9a3858a1ea74091 | 1 | 185 |
| sp23.stbl | c2a91ab866af7a24 | c2a91ab866af7a24 | 4a8b9b6bb7ee9e2f | 0 | 35 |
| sp24.stbl | 9b5a3aa9fcee5d4b | 9b5a3aa9fcee5d4b | 7541bc5a1d4f9f86 | 0 | 2 |
| sp25.stbl | b9042ced6f5b6d96 | b9042ced6f5b6d96 | 72b939fb49c9787b | 0 | 30 |
| sp26.stbl | 2885b602d05846f7 | 2885b602d05846f7 | a4d7bff84966a32f | 0 | 1 |
| sp28.stbl | 0b4c7e249f2e439b | 0b4c7e249f2e439b | 3e5f931a1cdeaf01 | 0 | 1 |
| sp29.stbl | 032a6ec96a547a38 | 032a6ec96a547a38 | 2a3efb79f804f476 | 0 | 26 |
| sp30.stbl | bd3dc9cda116349e | bd3dc9cda116349e | bd3dc9cda116349e | 0 | 0 |
| sp31.stbl | c80425e9e4de6ef2 | c80425e9e4de6ef2 | f7e253c375cfd9ee | 0 | 20 |
| sp32.stbl | 63f4261c79521bcc | 63f4261c79521bcc | 63f4261c79521bcc | 0 | 0 |
| sp33.stbl | ea474acc181ec586 | ea474acc181ec586 | 294e09037edf160f | 0 | 28 |
| sp34.stbl | 43c186e0826033ac | 43c186e0826033ac | 43c186e0826033ac | 0 | 0 |
| sp35.stbl | 18bab66e12f8085e | 18bab66e12f8085e | 8cf5195d5d1de765 | 0 | 26 |
| sp36.stbl | f6fbe37e0631ab8f | f6fbe37e0631ab8f | 485b8bd100214067 | 0 | 26 |
| sp37.stbl | 7a000318d7d4a09f | 7a000318d7d4a09f | 64cd3533b3ddb4c3 | 0 | 34 |
| sp38.stbl | 67470bce4bb71b43 | 67470bce4bb71b43 | 67470bce4bb71b43 | 0 | 0 |
| sp39.stbl | e62df1bc8c0a16ae | e62df1bc8c0a16ae | 1a1f873c63e7b3d5 | 0 | 39 |
| sp40.stbl | d05019bf544d9c1f | d05019bf544d9c1f | f2c4a42d6020c83a | 0 | 29 |
| sp41.stbl | 11cfea70e71d94d7 | 11cfea70e71d94d7 | a1163ce6c87a7adb | 0 | 30 |
| sp42.stbl | 453808279e68f7c8 | 453808279e68f7c8 | 453808279e68f7c8 | 0 | 0 |
| sp43.stbl | 1a40af011f9f67a9 | 1a40af011f9f67a9 | 0fa162a927906d53 | 0 | 26 |
| sp44.stbl | ab59b530f13d476c | ab59b530f13d476c | dd25ff6212359cbd | 0 | 1 |
| sp45.stbl | a712721cb1f20612 | a712721cb1f20612 | 2dd634d5a35784a3 | 0 | 28 |
| sp46.stbl | 54051d37eaa1df2d | 9076da8f6b5db556 | 3ff2bdb660fed505 | 4 | 235 |
| sp47.stbl | 9dd5ef34e4a815eb | 9dd5ef34e4a815eb | f435078163da9f31 | 0 | 31 |
| sp48.stbl | b2081e1b936f1555 | b2081e1b936f1555 | b2081e1b936f1555 | 0 | 0 |
| sp49.stbl | 43829f26bb8ad9a5 | ba85377fc4f77827 | 46a7fe1468ea75f6 | 18 | 361 |
| sp50.stbl | cb1c198d9702c54b | cb1c198d9702c54b | cb1c198d9702c54b | 0 | 0 |
| sp51.stbl | 3273447b34e4cf18 | 3273447b34e4cf18 | e06dd983a67fb73d | 0 | 31 |
| sp52.stbl | 814192bcff26e55f | 814192bcff26e55f | 98509119eb5fa96b | 0 | 37 |
| sp53.stbl | c8bbab321283e57f | c8bbab321283e57f | 3ac36b8d62168e81 | 0 | 41 |
| sp54.stbl | 0c425e0069db53c2 | 0c425e0069db53c2 | 50ad05556eb7a206 | 0 | 26 |
| sp55.stbl | e60d57a1f278ece8 | e60d57a1f278ece8 | 7ba32f5b060bb38d | 0 | 31 |
| sp57.stbl | ed9bc2081f35cdcc | ed9bc2081f35cdcc | cca2b8322a87f0b4 | 0 | 29 |
| sp58.stbl | 71be69509f7eec49 | 71be69509f7eec49 | c49f6f15590ac39f | 0 | 36 |
| sp59.stbl | 4ae37908b17a5c02 | 4ae37908b17a5c02 | 2c01d3ea5ee7f6bc | 0 | 16 |
| sp60.stbl | adaac00d7105db80 | adaac00d7105db80 | cb22b25a0eed13d4 | 0 | 14 |
| sp61.stbl | 01ed6039c327b94d | 01ed6039c327b94d | 6fa289620d385824 | 0 | 24 |
| sp63.stbl | 3547aa19417f8ddb | 3547aa19417f8ddb | dfedc717a385c315 | 0 | 27 |
| sp65.stbl | e384a649b4a5c0ff | e384a649b4a5c0ff | 73b3ae08728216bf | 0 | 36 |
| sp66.stbl | 65f5920c598102de | 65f5920c598102de | 65f5920c598102de | 0 | 0 |
| sp67.stbl | 38e005e98584162b | 38e005e98584162b | 6af9792b80e08a8b | 0 | 33 |
| sp68.stbl | c125e2e3dfa3457c | c125e2e3dfa3457c | 53b518240b6135b3 | 0 | 23 |
| sp69.stbl | 2814533b9cd76bf5 | 2814533b9cd76bf5 | 2814533b9cd76bf5 | 0 | 0 |
| sp70.stbl | bd6760930eae606a | bd6760930eae606a | a6f2a2e4a1c79e52 | 0 | 29 |
| sp71.stbl | cad24f882dd9a0db | cad24f882dd9a0db | 325204361119246b | 0 | 25 |
| sp73.stbl | 5510b4412ee23628 | 5510b4412ee23628 | cf922b52d5ff7cfc | 0 | 26 |
| sp74.stbl | 9c2026785f07ec0f | 9c2026785f07ec0f | 045585a78bfba657 | 0 | 26 |
| sp75.stbl | 570c982a9a24eca7 | 570c982a9a24eca7 | 776f517e2c624b72 | 0 | 32 |
| sp76.stbl | 1c09a5df481617c2 | 1c09a5df481617c2 | 1c09a5df481617c2 | 0 | 0 |
| sp77.stbl | 7006f62b91c69238 | 7006f62b91c69238 | b05c19752b2a14c6 | 0 | 28 |
| sp78.stbl | 9c2d3b1c4a632a60 | 9c2d3b1c4a632a60 | 9c2d3b1c4a632a60 | 0 | 0 |
| sp79.stbl | 9ed939f51659fc9b | 9ed939f51659fc9b | 93e155c62c23b31e | 0 | 38 |
| sp80.stbl | e43718f48aa36838 | e43718f48aa36838 | 6ba58b5fe5cb9e67 | 0 | 35 |
| sp82.stbl | dfaf9e47415ecc73 | dfaf9e47415ecc73 | ee4c8c5c31427138 | 0 | 31 |
| sp83.stbl | d840516d9e68f059 | d840516d9e68f059 | d4758b54375d6b00 | 0 | 5 |
| sp84.stbl | fb7f4d83b50e2da6 | fb7f4d83b50e2da6 | 988227040a6df802 | 0 | 4 |
| sp85.stbl | c9bf490a991bb590 | c9bf490a991bb590 | 2b76852b78df9732 | 0 | 36 |
| sp86.stbl | bdbc6dadbd9d50d7 | bdbc6dadbd9d50d7 | 879fdd7442f955fa | 0 | 34 |
| **bundle.package** | 961d553d732828d2 | c843d731f0e2d153 | c36b5c7e60771154 | 2,835 | 88,790 |
| **override.package** | a5d01d945fa9c59b | f6569325e9ba3881 | f6569325e9ba3881 | 2 | 0 |
