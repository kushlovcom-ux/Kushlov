# Account enrollment rollout

The API, website and native app share the same registration protocol. Deploy them as a coordinated release. No bulk conversion of user or wallet records is needed.

## Before release

1. Confirm that the target MongoDB deployment supports multi-document transactions. Use a replica set or a sharded cluster. A standalone server cannot commit registration. Check available index permissions and verify a restorable backup of the database and media. Rehearse the restore on a separate instance.
2. Run `npm run audit:auth` from apps/server with an explicit read-only `AUTH_AUDIT_URI` for a snapshot. The audit prints counts only. It does not read the application environment file. Review missing profile fields, wallet anomalies, duplicate identities and unique indexes. Investigate conflicts manually. Never merge by display name or create replacement wallets during migration.
3. Check unique indexes on user email and username, sparse unique indexes on verifiedPhone and firebaseUid, and unique user references on profiles and wallets. Enrollment also initializes its TTL index and verifies identity indexes before issuing drafts. Use dedicated staging OTP, Google and media credentials for real provider tests.
4. Test login, registration, linking, account changes, legacy completion, role restrictions, purchases and calls using staging web and the installed Android/iOS builds. Confirm actual Google OAuth app IDs, Firebase credentials, signing fingerprints, and notification configuration. Check that the terms and privacy URLs are current. Review the 18+ rule and terms version before promotion.

## Rollout

- Release compatible clients alongside the API. New clients request flow=2. Old clients can still log in to completed accounts. When registration or completion is required, older versions receive an update prompt. Do not point new clients at the legacy automatic-registration API.
- Previous access tokens trigger a refresh. An incomplete account receives a 15-minute restricted ticket after authentication. Abandonment leaves no new permanent user. No DOB or gender is invented. Missing details are filled at completion. Administrators and delegated admin staff retain their existing administrative access.
- The initial identity is mandatory. A second verified contact and a profile photo are optional. Password login requires a real email. Host applications are separate. Administrative verification remains in place.
- Check rates of login failures, update prompts, incomplete registrations, duplicate-key conflicts, transaction rollbacks, and OTP delivery errors. Compare new user, wallet and gift ledger counts against eligibility, and check a sample of existing account IDs and balances before widening rollout. Do not log tokens, OTPs or contact details.

## Recovery

Pause new enrollments and sensitive changes at the gateway if integrity checks fail. Keep the transaction-capable API for already-created passwordless accounts. Roll back client and API versions together only after compatibility has been checked. Do not roll back the database over newer purchases or delete new accounts. Reconcile individual discrepancies from the ledger and the isolated backup. The audit is read-only and does not require reversal.

## Local checks

Run `npm run test:auth` and `npm run test:payments` from apps/server. Both suites start disposable local MongoDB replica sets. Set MONGOD_BINARY for auth and MONGOD for payments if mongod is outside PATH. Leave KUSHLOV_LIVE_TEST_PHONE unset for offline SMS tests. Use the typecheck script in each app and Expo export for native bundle verification.
