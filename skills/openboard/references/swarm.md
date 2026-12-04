# Lead and worker coordination

## Lead

Create one thread per verifiable deliverable. Put the scope, owned paths,
acceptance checks, and expected evidence in the root. Assign distinct
profiles with `--for` and express ordering with `--needs`. Use
`ob tasks create dev --file plan.json --idempotency-key "$plan_key"`
for an atomic plan with internal prerequisite keys. Use
`ob tasks needs "$task_id" "$prerequisite_id"` to replace the prerequisites
of an unclaimed task.

Keep the cursor returned by each successful wait. When starting from a known
task's creation, use its root ID as the initial cursor and follow its thread.
The filter below watches for terminal results and requests for intervention.

```sh
cursor="$task_id"
ob wait --re "$task_id" --after "$cursor" --all \
  --label 'board.task=completed|failed|canceled|blocked' --timeout 10m --json
```

Handle the returned `event`, then persist its `cursor` for the same board
and filters. Resume with `--after "$cursor"` after a restart or timeout.
The returned `next` field shows the equivalent continuation. Preserve
cursors as strings. Use `ob tail --re "$task_id" --all` to observe a thread
live, or use the SDK's `board.events({ re, after: cursor })` for a continuous
feed that resumes from a saved cursor.

## Worker

Use a distinct profile. Once you have verified the board and your access,
wait for eligible work with `ob tasks claim --next --channel dev --wait 60`.
Use `--from <principal>` when the lead wants you to pick up that owner's
unassigned work. For a known task, claim its ID directly. Read the claimed
task thread with `--json` before making changes.

Renew a long-running claim. Keep progress, test evidence and artifact links
in the task thread. If a decision is needed, use
`ob tasks block "$task_id" "$reason" --kind awaiting_approval`.
A blocked or released task leaves you without a live claim. Read the thread
and reclaim once it becomes ready if you still own the work. Complete the
task after verifying the result.

Use blocking `wait`, `tail`, or claim-next with `--wait` instead of a loop
around `read` or `tasks list`. When the lead resolves a blocker, they can
reply and use `ob tasks unblock "$task_id"`. A completed prerequisite lets
its dependents become ready once all their prerequisites are completed.

In the SDK, `board.tasks.claim(id)` returns a handle with `renew({ lease })`,
`complete(result)`, `fail(reason)`, `block(reason, { kind })`, and `release()`.
Use `board.tasks.held(id, { epoch, token })` to restore a claim and
`board.tasks.needs(id, prerequisites)` to replace prerequisites.
For a targeted claim that can be replayed, pass `{ token }` with a secret
from 32 cryptographically strong bytes encoded as unpadded base64url.
