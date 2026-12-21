type StaffRolePolicy = {
  code: string;
  isBranchScoped?: boolean;
  staffCapabilities?: { management: boolean; operational: boolean };
};

export type StaffFormState = {
  name: string;
  email: string;
  phone: string;
  telegramUserId: string;
  password: string;
  roleCodes: string[];
  branchId: string;
  isActive: boolean;
};

const staffManagementRoles = new Set(["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"]);
const staffOperationalRoles = new Set(["CASHIER", "KITCHEN", "COURIER", "WAITER"]);
export const staffRoleConflict = "Boshqaruv va ishchi rollarini bitta xodimga biriktirib bo‘lmaydi.";

export function staffCapabilities(role: StaffRolePolicy) {
  return role.staffCapabilities ?? {
    management: staffManagementRoles.has(role.code),
    operational: staffOperationalRoles.has(role.code),
  };
}

const branchScopedRoles = new Set([
  "ADMIN",
  "BRANCH_MANAGER",
  "CASHIER",
  "WAITER",
  "KITCHEN",
  "COURIER",
]);

export function needsBranch(
  roleCodes: string[] | string,
  roles: StaffRolePolicy[] = [],
): boolean {
  const codes = Array.isArray(roleCodes) ? roleCodes : [roleCodes];
  return codes.some((roleCode) => {
    const role = roles.find((candidate) => candidate.code === roleCode);
    return role?.isBranchScoped ?? branchScopedRoles.has(roleCode);
  });
}

export function sameRoles(left: string[], right: string[]): boolean {
  return (
    left.length === right.length && left.every((role) => right.includes(role))
  );
}

/*
 * Rol belgisini almashtirish.
 *
 * TUZATILDI: ilgari oxirgi rolni olib tashlash urinishi JIMGINA rad
 * etilardi (`nextRoles.length ? nextRoles : form.roleCodes`) — checkbox
 * bosilardi, lekin belgi joyida qolardi va hech qanday sabab ko'rsatilmasdi.
 * Bu "tugma bor, lekin hech narsa qilmaydi" holatining aynan o'zi. Bundan
 * tashqari `validate()` dagi "Kamida bitta rol tanlanishi kerak" xatosi
 * hech qachon ko'rinmasdi, chunki bo'sh holatga yetib bo'lmasdi.
 *
 * Endi belgi HAR DOIM almashadi va bo'sh ro'yxat forma validatsiyasi orqali
 * maydon yonida aytiladi.
 */
export function toggleRole(
  form: StaffFormState,
  roleCode: string,
  checked: boolean,
): StaffFormState {
  return {
    ...form,
    roleCodes: checked
      ? [...new Set([...form.roleCodes, roleCode])]
      : form.roleCodes.filter((item) => item !== roleCode),
  };
}

/** Iflos (saqlanmagan) holatni aniqlash uchun formaning barqaror surati. */
export function snapshotStaffForm(form: StaffFormState): string {
  return JSON.stringify({ ...form, roleCodes: [...form.roleCodes].sort() });
}
