# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default-Deny Baseline**: Every path not explicitly matched is denied via `match /{document=**} { allow read, write: if false; }`.
2. **Verified Identity**: Every read/write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Owner Isolation**: All domain documents (`totes`, `bleReadings`, `rfidSnapshots`, `telemetryEvents`, `warehouseSettings`) must store `ownerId == request.auth.uid` on creation, keep `ownerId` immutable on update, and enforce `resource.data.ownerId == request.auth.uid` on `get` and `list`.
4. **PII Isolation**: Operator email is isolated in `/users/{userId}/private/info` and strictly denied from public `/users/{userId}` docs and unowned queries.
5. **No Privilege Escalation**: Operators can only register `/users/{userId}` with `role == 'OPERATOR'`; `/admins/{adminId}` is read-only to the owner/admin and never writable from client SDKs.
6. **Temporal Integrity**: `createdAt` must equal `request.time` on `create` and remain immutable on `update`; `updatedAt` must equal `request.time` on both `create` and `update`.
7. **Terminal Locking**: Once `telemetryEvents.status == 'VERIFIED_ARCHIVED'` or `totes.inspectionStatus == 'PASSED'` (for status transitions), non-admin updates cannot alter the locked status.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating `/totes/t1` with `request.auth == null`.
2. **Unverified Email Write**: Creating `/totes/t1` with `email_verified: false`.
3. **Identity Spoofing**: Creating `/totes/t1` with `ownerId: "victim-uid"` while signed in as `"attacker-uid"`.
4. **Shadow / Ghost Field**: Creating `/totes/t1` with an extra unknown field `isAdmin: true`.
5. **ID Poisoning**: Writing to `/totes/invalid id with spaces` or >128 char ID.
6. **String Size Exhaustion**: Writing `componentName` with 500 characters (`maxLength: 140`).
7. **PII Leak Attempt**: Reading `/users/victim-uid/private/info` as `"attacker-uid"`.
8. **Role Self-Escalation**: Creating `/users/attacker-uid` with `role: "ADMIN"`.
9. **Client Timestamp Spoofing**: Creating `/bleReadings/b1` with `createdAt: "2026-01-01T00:00:00Z"` instead of `request.time`.
10. **Immutable Field Tampering**: Updating `/totes/t1` to change `ownerId` or `epc` or `createdAt`.
11. **Terminal State Bypass**: Updating `/telemetryEvents/e1` when `status == 'VERIFIED_ARCHIVED'` as a non-admin operator.
12. **Blanket List Query Scraping**: Listing `/totes` without filtering by `ownerId == request.auth.uid`.
