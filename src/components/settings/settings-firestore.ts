import {
  FieldPath,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getFirebaseDb } from '@/lib/firebase';
import { normalizeEmail, type AssignableRole, type PermissionKey } from '@/lib/rbac';
import type { ShopDocConfig } from '@/lib/shop-context';
import type { AccessRequestRecord, StaffProfileRecord } from '@/components/settings/StaffAndRbacSection';

export interface LoadedSettingsBundle {
  configDoc: ShopDocConfig | null;
  staffProfiles: Record<string, StaffProfileRecord>;
  pendingRequests: AccessRequestRecord[];
}

export async function fetchSettingsBundle(
  shopId: string,
  includeAccessRequests: boolean,
): Promise<LoadedSettingsBundle> {
  const db = getFirebaseDb();
  const [configSnap, profilesSnap, reqSnap] = await Promise.all([
    getDoc(doc(db, 'shops', shopId, 'config', 'main')),
    getDocs(collection(db, 'shops', shopId, 'staff_profiles')).catch(() => ({ docs: [] })),
    includeAccessRequests
      ? getDocs(collection(db, 'shops', shopId, 'access_requests')).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
  ]);

  const staffProfiles: Record<string, StaffProfileRecord> = {};
  for (const d of profilesSnap.docs || []) {
    const data = d.data() as Record<string, unknown>;
    staffProfiles[d.id.toLowerCase()] = {
      email: String(data.email || d.id),
      status: data.status ? String(data.status) : undefined,
      uid: data.uid ? String(data.uid) : undefined,
    };
  }

  const pendingRequests: AccessRequestRecord[] = includeAccessRequests
    ? (reqSnap.docs || []).map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          email: normalizeEmail(String(data.email || d.id)),
        };
      })
    : [];

  return {
    configDoc: configSnap.exists() ? (configSnap.data() as ShopDocConfig) : null,
    staffProfiles,
    pendingRequests,
  };
}

export async function addAuthorizedStaff(
  shopId: string,
  email: string,
  role: AssignableRole,
): Promise<string> {
  const norm = normalizeEmail(email);
  const db = getFirebaseDb();
  const configRef = doc(db, 'shops', shopId, 'config', 'main');
  await setDoc(configRef, { authorized_emails: arrayUnion(norm) }, { merge: true });
  await updateDoc(configRef, new FieldPath('staff_roles', norm), role);
  await deleteDoc(doc(db, 'shops', shopId, 'access_requests', norm)).catch(() => {});
  return norm;
}

export async function removeAuthorizedStaff(shopId: string, email: string): Promise<void> {
  const norm = normalizeEmail(email);
  const db = getFirebaseDb();
  const configRef = doc(db, 'shops', shopId, 'config', 'main');
  if (norm !== email) {
    await updateDoc(
      configRef,
      'authorized_emails',
      arrayRemove(email, norm),
      new FieldPath('staff_roles', email),
      deleteField(),
      new FieldPath('staff_roles', norm),
      deleteField(),
      new FieldPath('user_permissions', norm),
      deleteField(),
    );
  } else {
    await updateDoc(
      configRef,
      'authorized_emails',
      arrayRemove(email),
      new FieldPath('staff_roles', email),
      deleteField(),
      new FieldPath('user_permissions', norm),
      deleteField(),
    );
  }
  await deleteDoc(doc(db, 'shops', shopId, 'staff_profiles', norm)).catch(() => {});
}

export async function updateAuthorizedStaffRole(
  shopId: string,
  email: string,
  role: AssignableRole,
): Promise<void> {
  const db = getFirebaseDb();
  const configRef = doc(db, 'shops', shopId, 'config', 'main');
  await updateDoc(configRef, new FieldPath('staff_roles', email), role);
}

export async function saveUserPermissionOverrides(
  shopId: string,
  email: string,
  overrides: Partial<Record<PermissionKey, boolean>>,
): Promise<string> {
  const norm = normalizeEmail(email);
  const db = getFirebaseDb();
  const configRef = doc(db, 'shops', shopId, 'config', 'main');
  if (Object.keys(overrides).length === 0) {
    await updateDoc(configRef, new FieldPath('user_permissions', norm), deleteField());
  } else {
    await updateDoc(configRef, new FieldPath('user_permissions', norm), overrides);
  }
  return norm;
}

export async function clearUserPermissionOverrides(shopId: string, email: string): Promise<string> {
  const norm = normalizeEmail(email);
  const db = getFirebaseDb();
  await updateDoc(
    doc(db, 'shops', shopId, 'config', 'main'),
    new FieldPath('user_permissions', norm),
    deleteField(),
  );
  return norm;
}

export async function saveRolePermissionMap(
  shopId: string,
  role: AssignableRole,
  roleMap: Partial<Record<PermissionKey, boolean>>,
): Promise<void> {
  const db = getFirebaseDb();
  await setDoc(
    doc(db, 'shops', shopId, 'config', 'main'),
    { role_permissions: { [role]: roleMap } },
    { merge: true },
  );
}

export async function resetRolePermissionsToDefaults(
  shopId: string,
  role: AssignableRole,
): Promise<void> {
  const db = getFirebaseDb();
  await updateDoc(
    doc(db, 'shops', shopId, 'config', 'main'),
    new FieldPath('role_permissions', role),
    deleteField(),
  );
}

export async function dismissAccessRequest(shopId: string, email: string): Promise<string> {
  const norm = normalizeEmail(email);
  const db = getFirebaseDb();
  await deleteDoc(doc(db, 'shops', shopId, 'access_requests', norm));
  return norm;
}
