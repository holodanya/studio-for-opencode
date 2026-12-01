# Roadmap

This is a living document describing where **Studio for OpenCode** is headed.
Items are not commitments; priorities may change based on feedback.

## Beta goals

The `0.1.0-beta.x` series aims to validate the core experience:

- A stable, portable Windows desktop studio wrapping the OpenCode engine.
- Out-of-the-box free models, plus bring-your-own cloud and local providers.
- A clean, single-folder data model that is easy to back up, move, and update.
- Clear, honest documentation for non-technical users.

## Known limitations

- **Unsigned binary.** The beta is not code-signed, so Windows SmartScreen shows
  a warning on first run.
- **Windows only.** No macOS or Linux build yet.
- **Large download.** The bundled engine binary (~213 MB) makes the ZIP large.
- **Beta quality.** Missing features, rough edges, and possible breaking changes
  between releases are expected.

## Next steps

1. **Code signing** — sign the executable so SmartScreen no longer warns and
   users can trust the binary.
2. **Signed automatic updates** — replace manual/scripted updates with signed,
   in-app updates.
3. **macOS build** — add a signed macOS (and later Linux) build.
4. **Rename completion** — finish renaming all identifiers, app IDs, and assets
   to "Studio for OpenCode".
5. **Opt-in telemetry** — add optional, explicit-consent telemetry (never
   silent) to guide development; off by default and always disableable.
6. **Config schema versioning and automatic migrations** — version the config
   format and migrate existing settings forward automatically on upgrade.
7. **Plugin API stability** — define and stabilize a documented plugin API so
   third-party plugins keep working across releases.

## How to influence this

Open an issue on the
[issue tracker](https://github.com/holodanya/studio-for-opencode/issues) to
request features or report problems. Feedback from real users drives priority.
