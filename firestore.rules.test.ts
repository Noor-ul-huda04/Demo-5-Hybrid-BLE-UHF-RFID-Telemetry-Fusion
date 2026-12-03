// Security specification test vectors corresponding to security_spec.md ("Dirty Dozen").
// Intended for verification against Firestore Rules Unit Testing when emulator is active.

export interface DirtyPayloadCase {
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list';
  authUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyPayloadCase[] = [
  {
    name: '1. Unauthenticated Write to /totes',
    collectionPath: '/totes/uid1__TOTE-01',
    operation: 'create',
    authUid: null,
    emailVerified: false,
    payload: { ownerId: 'uid1', toteId: 'TOTE-01' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Email Write',
    collectionPath: '/totes/uid1__TOTE-01',
    operation: 'create',
    authUid: 'uid1',
    emailVerified: false,
    payload: { ownerId: 'uid1', toteId: 'TOTE-01' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Identity Spoofing via mismatched ownerId',
    collectionPath: '/totes/victim__TOTE-01',
    operation: 'create',
    authUid: 'attacker',
    emailVerified: true,
    payload: { ownerId: 'victim', toteId: 'TOTE-01' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Shadow Ghost Field Injection',
    collectionPath: '/totes/uid1__TOTE-01',
    operation: 'create',
    authUid: 'uid1',
    emailVerified: true,
    payload: { ownerId: 'uid1', toteId: 'TOTE-01', shadowOverride: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Document ID Poisoning (invalid characters)',
    collectionPath: '/totes/bad id with spaces!',
    operation: 'create',
    authUid: 'uid1',
    emailVerified: true,
    payload: { ownerId: 'uid1', toteId: 'TOTE-01' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. String Boundary Exhaustion',
    collectionPath: '/totes/uid1__TOTE-01',
    operation: 'create',
    authUid: 'uid1',
    emailVerified: true,
    payload: { ownerId: 'uid1', componentName: 'A'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Cross-User PII Read Attempt',
    collectionPath: '/users/victim/private/info',
    operation: 'get',
    authUid: 'attacker',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Privilege Escalation via Role Field',
    collectionPath: '/users/attacker',
    operation: 'create',
    authUid: 'attacker',
    emailVerified: true,
    payload: { uid: 'attacker', displayName: 'Attacker', role: 'ADMIN', warehouseName: 'A' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Client Timestamp Spoofing',
    collectionPath: '/bleReadings/uid1__BLE-01',
    operation: 'create',
    authUid: 'uid1',
    emailVerified: true,
    payload: { ownerId: 'uid1', bleDeviceId: 'BLE-01', createdAt: '2026-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Immutable Field Mutation on Update',
    collectionPath: '/totes/uid1__TOTE-01',
    operation: 'update',
    authUid: 'uid1',
    emailVerified: true,
    payload: { ownerId: 'other-user', epc: 'MODIFIED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Terminal State Bypass on Archived Telemetry Event',
    collectionPath: '/telemetryEvents/uid1__EVT-01',
    operation: 'update',
    authUid: 'uid1',
    emailVerified: true,
    payload: { status: 'RECORDED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unauthorized Blanket Collection List',
    collectionPath: '/totes',
    operation: 'list',
    authUid: 'attacker',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
];
