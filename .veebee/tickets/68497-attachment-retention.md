---
id: 68497
title: Expire linked attachments and make room for new uploads
milestone: M15-operations
package: driver-sql
modes: [hosted]
status: done
claimed_by: codex
---

## What the user does

An operator sets a 30-day attachment lifetime for one hosted organization
with a 50 GB storage limit. When an upload needs room sooner, the oldest
eligible attachments expire first. File contents move to private S3 storage so
the hosted database volume need only hold their metadata. Other organizations
keep their existing storage settings.

## Done when

- [x] An authorized operator can inspect, enable, change and disable the
      policy. Changes and collections are audited.
- [x] A durable job expires existing and future linked files by upload time.
- [x] Admission keeps the hard byte ceiling and the 1% text reserve. Eviction
      rolls back if the new upload fails. Shared hashes are charged once.
- [x] Messages survive, pending schedules and unshipped backups are protected,
      and hosted restore honors recorded removals.
- [x] Exercise the policy on SQLite and Postgres, including competing workers.
- [x] Store new payloads directly in S3, migrate existing compressed files
      after read-back verification and retry failed transfers safely.
- [x] Clean up abandoned objects and the last reference after commit. Verify
      downloads, isolation, recovery and accounting across the transition.

## Out of scope

Deleting messages, altering backup bucket lifecycle, changing other tenants'
settings, or enabling the policy by default.
