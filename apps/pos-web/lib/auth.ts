"use client";
import {
  getMazettoFoodApiBaseUrl,
  isMazettoFoodHost,
} from "./mazetto-food-host.mjs";

export type MazettoRole =
  | "SUPER_ADMIN"
  | "ADMIN"
  | "BRANCH_MANAGER"
  | "CASHIER"
  | "WAITER"
  | "KITCHEN"
  | "COURIER"
  | "ACCOUNTANT";

export type AuthUser = {
  id: string;
  email?: string;
  phone?: string;
  employeeId?: string;
  branchId?: string;
  tenantId?: string;
  membershipId?: string;
  credentialVersion?: number;
  isGlobalScope?: boolean;
  tenantFeatures?: string[];
  roles: string[];
  permissions: string[];
};

const shiftManagementRoles = new Set(["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"]);

export function canOpenOwnStaffShift(user: AuthUser | null): boolean {
  if (!user || !hasPermission(user, "SHIFT_OPEN")) return false;
  return !user.roles.some((role) => shiftManagementRoles.has(role)) &&
    !hasPermission(user, "ADMIN_ACCESS") &&
    !["DASHBOARD_VIEW", "PAYMENT_VIEW", "REPORT_EXPENSES_VIEW"].every(
      (permission) => hasPermission(user, permission),
    );
}

export type AuthTokens = {
  accessToken: string;
  refreshToken?: string;
  tokenType: "Bearer";
};

export type AuthSession = {
  user: AuthUser;
  tokens: AuthTokens;
  staffAuthSameOrigin?: true;
};

/**
 * Rol nomlari — interfeysda ko'rsatish uchun.
 *
 * Backend rol kodlarini (`SUPER_ADMIN`) qaytaradi; foydalanuvchiga kod emas,
 * lavozim ko'rsatiladi.
 */
export const roleLabels: Record<MazettoRole, string> = {
  SUPER_ADMIN: "Bosh administrator",
  ADMIN: "Administrator",
  BRANCH_MANAGER: "Filial menejeri",
  CASHIER: "Kassir",
  WAITER: "Ofitsiant",
  KITCHEN: "Oshxona",
  COURIER: "Kuryer",
  ACCOUNTANT: "Buxgalter",
};

export const authStorageKey = "mazetto.auth.session";

export const roleRedirects: Record<MazettoRole, string> = {
  SUPER_ADMIN: "/admin/dashboard",
  ADMIN: "/admin/dashboard",
  BRANCH_MANAGER: "/manager/dashboard",
  CASHIER: "/shift",
  WAITER: "/waiter",
  KITCHEN: "/kitchen",
  COURIER: "/courier",
  ACCOUNTANT: "/accounting",
};

const customAdminRedirects = [
  { permission: "DASHBOARD_VIEW", href: "/admin/dashboard" },
  { permission: "ORDER_VIEW", href: "/admin/orders" },
  { permission: "ONLINE_ORDER_VIEW", href: "/admin/online-orders" },
  { permission: "KITCHEN_VIEW", href: "/admin/kitchen-monitor" },
  { permission: "COURIER_MANAGE", href: "/admin/couriers" },
  { permission: "CUSTOMER_VIEW", href: "/admin/customers" },
  { permission: "MENU_VIEW", href: "/admin/products" },
  { permission: "HOMEPAGE_MANAGE", href: "/admin/homepage" },
  { permission: "BRANCH_VIEW", href: "/admin/branches" },
  { permission: "DEVICE_VIEW", href: "/admin/devices" },
  { permission: "RECEIPT_VIEW", href: "/admin/receipts" },
  { permission: "PAYMENT_VIEW", href: "/admin/payments" },
  { permission: "RECEIPT_PRINT", href: "/admin/printers" },
  { permission: "STAFF_VIEW", href: "/admin/staff" },
  { permission: "ROLE_VIEW", href: "/admin/roles" },
  { permission: "SHIFT_VIEW_BRANCH", href: "/admin/shifts" },
  { permission: "REPORT_SALES_VIEW", href: "/admin/reports" },
  { permission: "REPORT_PRODUCTS_VIEW", href: "/admin/reports" },
  { permission: "REPORT_EMPLOYEES_VIEW", href: "/admin/reports" },
  { permission: "REPORT_EXPENSES_VIEW", href: "/admin/reports" },
  { permission: "INVENTORY_VIEW", href: "/admin/inventory" },
  { permission: "RECIPE_MANAGE", href: "/admin/recipes" },
  { permission: "SETTING_MANAGE", href: "/admin/settings" },
  { permission: "AUDIT_VIEW", href: "/admin/audit" },
] as const;

const adminWorkspacePermissions = customAdminRedirects.map(
  (entry) => entry.permission,
);

export function getApiBaseUrl(): string {
  const hostname = typeof window === "undefined" ? "" : window.location.hostname;

  // Use the restaurant's verified API hostname in production. This gives the
  // backend an unambiguous tenant Host instead of relying on an internal
  // Next.js rewrite to preserve the browser-facing hostname.
  const tenantApiBaseUrl = getMazettoFoodApiBaseUrl(hostname);
  if (tenantApiBaseUrl && process.env.NODE_ENV === "production") {
    return tenantApiBaseUrl;
  }

  if (isMazettoFoodHost(hostname)) {
    return "/api/v1";
  }

  if (
    typeof window !== "undefined" &&
    window.navigator.userAgent.includes("MAZETTO-Desktop/")
  ) {
    return "http://127.0.0.1:7359/api/v1";
  }

  return process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api/v1";
}

export function getStaffLoginApiBaseUrl(): string {
  const hostname = typeof window === "undefined" ? "" : window.location.hostname;
  // Keep sign-in and its refresh cookie on the staff panel's own origin.
  // WebSocket and other API traffic retain their existing routing.
  if (getMazettoFoodApiBaseUrl(hostname)) return "/api/v1";
  return getApiBaseUrl();
}

export function getStaffSessionApiBaseUrl(session: AuthSession): string {
  // Legacy browser sessions keep using the host that issued their HttpOnly
  // refresh cookie. Changing that host would force users to reauthenticate.
  return session.staffAuthSameOrigin === true ? getStaffLoginApiBaseUrl() : getApiBaseUrl();
}

export function getPrimaryRedirect(user: AuthUser): string {
  const orderedRoles: MazettoRole[] = [
    "SUPER_ADMIN",
    "ADMIN",
    "BRANCH_MANAGER",
    "CASHIER",
    "WAITER",
    "KITCHEN",
    "COURIER",
    "ACCOUNTANT",
  ];
  const role = orderedRoles.find((candidate) => {
    if (!user.roles.includes(candidate)) return false;
    const target = roleRedirects[candidate];
    return !isStaffWorkspacePath(target) || canAccessStaffWorkspace(user, target);
  });

  if (role) {
    return roleRedirects[role];
  }

  if (hasPermission(user, "ADMIN_ACCESS")) {
    const adminRoute = customAdminRedirects.find((entry) =>
      hasPermission(user, entry.permission),
    );

    if (adminRoute) {
      return adminRoute.href;
    }
  }

  return getAccessiblePanels(user)[0]?.href ?? "/access-denied";
}

export function hasPermission(
  user: AuthUser | null,
  permission: string,
): boolean {
  return Boolean(
    user?.permissions.includes("*") || user?.permissions.includes(permission),
  );
}

export function hasRole(user: AuthUser | null, roles: string[]): boolean {
  return Boolean(user && roles.some((role) => user.roles.includes(role)));
}

// Tenant auth supplies employeeId only for an active employee matching the
// membership's branch. Never use a device, selected filter, wildcard role,
// or account-wide scope as proof of a branch staff assignment.
export function hasAssignedStaffBranch(user: AuthUser | null): boolean {
  return Boolean(
    typeof user?.branchId === "string" && user.branchId.trim() &&
    typeof user.employeeId === "string" && user.employeeId.trim(),
  );
}

const staffWorkspaceRoots = ["/shift", "/pos", "/kitchen", "/waiter", "/courier"] as const;

export function isStaffWorkspacePath(pathname: string): boolean {
  const path = pathname.replace(/[?#].*$/, "").replace(/\/+$/, "");
  return staffWorkspaceRoots.some((root) =>
    path === root || path.startsWith(`${root}/`),
  );
}

// Mirrors direct-entry page permissions (including non-launcher subroutes).
// Only these UI routes are mounted; API authorization remains on the server.
export function canAccessStaffWorkspace(user: AuthUser | null, pathname: string): boolean {
  const path = pathname.replace(/[?#].*$/, "").replace(/\/+$/, "");
  if (!hasAssignedStaffBranch(user)) return false;

  switch (path) {
    case "/shift":
    case "/pos/shifts":
      return hasPermission(user, "SHIFT_VIEW_OWN");
    case "/pos":
      return hasPermission(user, "POS_USE");
    case "/pos/payment":
      return hasPermission(user, "PAYMENT_CREATE");
    case "/pos/history":
      return hasPermission(user, "SHIFT_VIEW_OWN") || hasPermission(user, "SHIFT_VIEW_BRANCH");
    case "/kitchen":
    case "/kitchen/history":
      return hasPermission(user, "KITCHEN_VIEW");
    case "/waiter":
      return hasPermission(user, "TABLE_VIEW");
    case "/courier":
      return hasPermission(user, "COURIER_DELIVERY_VIEW");
    default:
      return /^\/pos\/receipt\/[^/]+$/.test(path) && hasPermission(user, "RECEIPT_VIEW");
  }
}

export type WorkspacePanel = {
  title: string;
  description: string;
  href: string;
  permissions: string[];
  anyPermissions?: readonly string[];
};

const workspacePanels: WorkspacePanel[] = [
  {
    title: "Admin boshqaruv",
    description: "Filial, xodim, menyu va hisobotlarni boshqarish",
    href: "/admin/dashboard",
    permissions: ["ADMIN_ACCESS"],
    anyPermissions: adminWorkspacePermissions,
  },
  {
    title: "Kassa",
    description: "Smena ochish, POS va to'lovlarni yuritish",
    href: "/shift",
    permissions: ["SHIFT_VIEW_OWN"],
  },
  {
    title: "POS terminal",
    description: "Buyurtma yaratish va mahsulotlarni tez tanlash",
    href: "/pos",
    permissions: ["POS_USE"],
  },
  {
    title: "Oshxona",
    description: "Tayyorlash jarayoni va oshxona statuslari",
    href: "/kitchen",
    permissions: ["KITCHEN_VIEW"],
  },
  {
    title: "Ofitsiant",
    description: "Stol buyurtmalari va zal xizmatlari",
    href: "/waiter",
    permissions: ["TABLE_VIEW"],
  },
  {
    title: "Kuryer",
    description: "Yetkazish manzillari, aloqa va navigatsiya",
    href: "/courier",
    permissions: ["COURIER_DELIVERY_VIEW"],
  },
  {
    title: "Buxgalteriya",
    description: "Moliyaviy ko'rsatkichlar va hisobotlar",
    href: "/accounting",
    permissions: ["DASHBOARD_VIEW"],
  },
];

export function getAccessiblePanels(user: AuthUser | null): WorkspacePanel[] {
  if (!user) {
    return [];
  }

  const seen = new Set<string>();

  return workspacePanels.filter((panel) => {
    const allowed =
      panel.permissions.every((permission) =>
        hasPermission(user, permission),
      ) &&
      (!panel.anyPermissions ||
        panel.anyPermissions.some((permission) =>
          hasPermission(user, permission),
        ));

    if (
      !allowed ||
      seen.has(panel.href) ||
      (isStaffWorkspacePath(panel.href) && !canAccessStaffWorkspace(user, panel.href))
    ) {
      return false;
    }

    seen.add(panel.href);
    return true;
  });
}
