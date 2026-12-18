# JB’s crew time clock

Owners and approved crew open **Time Clock** from the app’s bottom bar.
Crew may also open `/crew/time-clock` directly using their verified JB’s app account. An owner must
enable the member’s email under **Crew access**. No email is sent on enable.
Owners see the latest 200 company shifts; workers see their latest 100.
Punches require internet and use server-side time. No GPS, payroll calculation
or time edits are included.

## Verify before release

1. Apply `20261218015700_crew_time_clock.sql` to a test Supabase project using
   the existing migration workflow. Confirm that anonymous and authenticated
   roles have no direct read/write privileges on either new table and that
   double clock-ins are blocked by the unique index.
2. Configure the test deployment with its Supabase URL, browser publishable key
   via `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and server-only
   `SUPABASE_SECRET_KEY` (or the existing service-role variable). Exercise a
   verified owner, an enrolled crew account, and an unenrolled test customer.
   Verify a punch survives a reload and does not appear for another worker.
   Do not use live employee records or send external invitations for testing.
3. Run `npm run verify`. For just the time clock browser check after a build,
   run `JBS_ONLY_CLOCK=1 npm run test:browser`.
4. After preview verification, apply the additive production migration before
   promoting the app. A rollback of the app does not require deleting records.

## First sign-in with a temporary password

Use a unique, randomly generated password per approved worker and hand it off privately.
Provision the worker through Supabase Auth Admin (not by inserting auth rows).
For an owner-verified worker, configure the short-lived temporary password and trusted
`app_metadata.jbs_password_setup` with `expires_at` (ISO UTC) and `temporary_hash`
(SHA-256 hex of the random temporary password). Do not enable this for owners.
Do not use a shared or predictable password or send one without the owner's approval.

The regular sign-in opens the new-password form. The time-clock API denies access
while setup is pending; only the authenticated worker may finalize it. After saving
a different password, the browser signs in again rather than using the setup token.
If the temporary credential expires, the owner should reissue a fresh credential.
