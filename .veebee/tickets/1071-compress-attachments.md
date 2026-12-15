---
id: 1071
title: Compress attachments and preserve space for replies
milestone: M15-operations
package: driver-sql
modes: [local, hosted]
status: done
claimed_by: codex
issue: 1071
---

## What the user does

Return work in a thread even when new files have filled the upload allowance.
An operator can inspect usage and change the byte limit with an audit trail.

## Done when

- [x] Upload a compressible file larger than the available quota, post it and
      download the original bytes with the original metadata. Charge only the
      smaller stored representation once per organization.
- [x] At the upload boundary a new file fails with a useful hint while a text
      reply still succeeds. The configured total remains a hard limit.
- [x] Read legacy files, recover backups, and release the exact charge when
      the last unattached copy expires. Enable hosted compression only after
      the old readers have drained and compact existing files without downtime.
- [x] Change storedBytes through the operator command and read the audit entry.

## Out of scope

Raising defaults, changing the plan, deleting users' data, changing the wire
format of files or backups, and changing the 4 MiB upload cap.
