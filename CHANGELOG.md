# Changelog

All notable changes to the Box Of Synths MCP server are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
The version tracks the plugin's.

## [Unreleased]

### Added
- **`plugin_draw_wave` and `plugin_use_draw_take`** (24 Nov 2026): send a drawn waveform (or a named
  sine / saw / square / triangle / pulse) to the running plugin as `agent.draw.json`; the app's own
  matcher recreates it (no AI, free), saves every take and puts take 1 on the synth. The takes come
  back without their patches, and `plugin_use_draw_take` loads another one from the Outbox result.
  25 tools.
- **`plugin_set_theme`** (James, 11 Sep 2026: "Can MCP affect theme? Should be yes"): a theme id,
  a whole theme JSON from `make_theme` to install, and/or the appearance (dark / light / system),
  dropped in the plugin's Inbox as `*.theme.json`. The plugin's `status.json` now carries `theme`,
  `appearance` and `themes` (every built-in and installed id), so `plugin_status` says what there
  is to pick from.
- **Licence gate**: Box Of Synths is a licensed plugin now. Every tool except
  `get_capabilities`, `contract_version`, `plugin_status`, `list_params` and `get_schema`
  refuses to run (an MCP error result, not a crash) unless `src/lib/licence.ts`'s
  `licenceState()` sees this machine as activated -- read from the plugin's `status.json`
  or its settings file, with a `BOSYN_LICENCE_STATE` dev override. `get_capabilities` and
  `plugin_status` both report `licence: {state, activated, source}`. See README.md's
  Activation section.
- **`get_capabilities`**: the capability descriptor. Every closed vocabulary in the recipe
  contract, the hard limits, the size of the parameter registry and knowledge base, which
  optional features are available on this machine right now (rendering needs the built
  binary; the plugin bridge reports whether an instance is open), and the suggested order
  of calls. Assembled from the real exported constants, so a vocabulary cannot drift out
  of it. It also states `server.inference: "none"`: the server never calls a model, and a
  connecting one should know it is the designer.
- **`contract_version`**: the handshake underneath it. Reports the schema this server
  stamps and the oldest it reads; given the caller's own schema it says whether the two
  can interoperate, so a mismatch fails in one call with a sentence explaining it instead
  of downstream as a pile of validation errors.
- **`resolve_identity`**: the retrieval-only path. Runs the designer's identity gate over a
  free-text request and reports the iconic record and the synth architecture it elected,
  with scores, without designing anything. The matchers were lifted out of `design()`
  rather than reimplemented, so the answer cannot drift from what `design_patch` acts on.
- **`clamp_patch`**: the forgiving counterpart to `validate_patch`. Canonicalises, then
  pulls every registry-addressable parameter into range through the same `resolveValue`
  that `set_param` uses, and reports every value it clamped or dropped with its path.
  Whatever clamping cannot repair -- a bad closed-vocabulary value, which it deliberately
  does not guess at -- is returned in `remaining_errors`.
- `--config`, `--version` and `--help` on the stdio entry point. `--config` prints the
  client config entry naming this exact install, for whatever writes it later.

### Changed
- `designer.ts` exports `matchIconic` and `matchArchitecture`; `design()` now calls them.
  A pure refactor -- behaviour is byte-identical, and the whole suite including the
  12-request designer cross-check was green before and after.
- The server version now comes from `package.json` rather than a second hard-coded string.

### Fixed
- The README said the registry held 95 parameters. It has held 110 since FM and additive
  synthesis landed.

## [0.2.0] - 2026-09-06

### Added
- A **stdio transport** (`dist/stdio.js`, `npm run start:stdio`, the `mcp-box-of-synths`
  bin) so Claude Desktop, Claude Code and any local MCP client can run the server as a
  child process. Same seventeen tools as the HTTP transport (twenty-one since).
- The recipe port now carries the whole schema-2 contract: `modules` (the pre-amp
  channel, octaver, fuzz, bit crusher, flange, phaser), `post.on`, `mix` (gain, pan,
  limiter ceiling), `links` (including the sidechain's negative depths), slots with
  `kind`, `ref` and `locked`, and a `tip` on each control.
- Accessors for every registry id (95): `set_param` reaches the modules and the mix
  block. `fx.octave.mix` is the two-sided dial: left of centre an octave down, right an
  octave up.
- `validate_patch` checks the new blocks; `get_schema` documents them.
- `src/test/contract.test.ts` and `src/test/stdio.test.ts` (104 tests).
- `CHANGELOG.md`, `.env.example`, `.dockerignore`, GitHub Actions workflows (`ci.yml`
  builds and tests on push; `build.yml` publishes an image on a version tag), and the
  repository itself: this is the first commit.

### Changed
- `package.json` is `private`: the server is built, not published, until James says so.
- `data/params.generated.json` and `data/synths.json` regenerated from the plugin as
  of 6 Sep 2026.

## [0.1.0] - 2026-09-05

### Added
- The server: parameter registry, patch schema, knowledge search, design, render,
  validate, set_param, add/remove slot, make_theme, the preset library, and the
  running plugin's Inbox/Outbox (`plugin_status`, `plugin_read_requests`,
  `plugin_load_patch`, `plugin_request_design`). Streamable HTTP, stateless.
