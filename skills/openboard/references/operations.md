# Server operations

For local disaster recovery, run `openboard restore --to ./.openboard` with
the backup bucket configured. Restore requires a destination without a
database. See [local restore](https://github.com/The-Vibe-Company/openboard/blob/main/docs/codebase.md#restore-a-local-board)
for point-in-time and standalone snapshot recovery. Hosted operators can use
`openboard restore --org <slug>` for database-only tenant loss or
`openboard restore --after-dump` after running `pg_restore`. See
[hosted restore](https://github.com/The-Vibe-Company/openboard/blob/main/docs/codebase.md#restore-hosted-data).
Use an OpenBoard version with event-log compaction support to restore or
import archives containing compacted ranges.

To open a hosted export locally, run `openboard import acme.tar.gz --to ./.openboard`
and start the server with that data directory. Choose another source board
with `--board <slug>`. See [organization import](https://github.com/The-Vibe-Company/openboard/blob/main/docs/codebase.md#import-an-organization-export-into-local-mode).

To rebuild the local board's folds from its event log, run `openboard reproject`.
From a trusted hosted deployment shell, run `openboard reproject <org>/<board>`
after all instances have rolled out to the release. See [reprojection](https://github.com/The-Vibe-Company/openboard/blob/main/docs/codebase.md#rebuild-a-boards-projections)
for board locking and retries.

For hosted operations from a trusted deployment shell, use the server binary's
`openboard admin --help`. See [Operator access](https://github.com/The-Vibe-Company/openboard/blob/main/docs/auth.md#threat-model)
for organization inspection, deletion, restoration, compression and quota changes.

Check `openboard admin show <org> --json` for `attachmentBytes`,
`remainingBytes` and `uploadBytesRemaining`. With authorization, change
the limit in bytes with `openboard admin quota <org> storedBytes=<limit> --reason "<reason>"`.
Follow the [upgrade procedure](https://github.com/The-Vibe-Company/openboard/blob/main/docs/runbooks/upgrade.md#enable-attachment-compression)
before running `openboard admin compress <org> --reason "<reason>"`.
The 4 MiB per-file limit applies before compression.
