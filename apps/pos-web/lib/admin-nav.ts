import type { IconName } from "../components/admin-ui/icon";
import { hasPermission, hasRole, type AuthUser } from "./auth";

/*
 * Admin navigatsiyasi — deklarativ, permission asosida.
 *
 * Manba: docs/admin-redesign/05-rbac/RBAC_UI_MATRIX.md §5
 *
 * QOIDA (RBAC JSON developer_rules.frontend):
 * Bu yerdagi filtrlash faqat UX uchun. Haqiqiy authorization backendda.
 * Menyuni yashirish himoya emas — har bir route o'zining PermissionGuard'iga ega
 * bo'lishi shart.
 *
 * Faqat MAVJUD route'lar ro'yxatda. 3-bosqichda yangi modullar qo'shilgani sayin
 * shu yerga ham qo'shiladi (PLAN.md §3).
 */

export type AdminNavItem = {
  label: string;
  href: string;
  permission: string;
  /**
   * Menyu ikonkasi.
   *
   * Ilgari bu yerda ikonka yo'q edi va sidebar `label.slice(0, 1)` ni
   * ko'rsatardi — 23 elementdan 13 tasi bir xil harfga tushardi, ya'ni
   * yig'ilgan menyu navigatsiya sifatida ishlamasdi.
   */
  icon: IconName;
  /**
   * Route'ning `RoleGuard` ro'yxati.
   *
   * Menyu route bilan AYNAN mos bo'lishi uchun kerak: permission bor, lekin
   * RoleGuard rad etadigan holatda menyu elementi ko'rsatilmasligi shart —
   * aks holda foydalanuvchi bosib `/access-denied` ga tushadi.
   */
  roles: string[];
  /** Asosiy permission o'rniga shulardan bittasi ham elementni ochadi. */
  anyPermissions?: string[];
  /** Faol holatni aniqlashda shu prefiksdagi barcha yo'llar hisobga olinadi. */
  matchPrefix?: string;
  featureCode?: string;
};

export type AdminNavGroup = {
  id: string;
  label: string;
  items: AdminNavItem[];
};

export const adminNavGroups: AdminNavGroup[] = [
  {
    id: "home",
    label: "Bosh sahifa",
    items: [
      {
        label: "Bosh sahifa",
        icon: "gauge",
        href: "/admin/dashboard",
        permission: "DASHBOARD_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      /*
       * Rolga xos landing sahifalari (PHASE 6 A6).
       *
       * BRANCH_MANAGER login'dan keyin `/manager/dashboard` ga, ACCOUNTANT esa
       * `/accounting` ga tushadi (`lib/auth.ts` dagi `roleRedirects`), lekin bu
       * ikkala yo'l menyuda YO'Q edi — foydalanuvchi boshqa bo'limga o'tsa o'z
       * bosh sahifasiga qaytolmasdi.
       *
       * `roles` ataylab tor: SUPER_ADMIN uchastkasi `lib/route-access.ts` da
       * ochiq qoladi (u URL orqali kira oladi), lekin menyuda uchta dashboard
       * ko'rsatilmaydi.
       */
      {
        label: "Filial bosh sahifasi",
        icon: "monitor",
        href: "/manager/dashboard",
        permission: "DASHBOARD_VIEW",
        roles: ["BRANCH_MANAGER"],
      },
      {
        label: "Buxgalteriya",
        icon: "banknote",
        href: "/accounting",
        permission: "DASHBOARD_VIEW",
        roles: ["ACCOUNTANT"],
      },
    ],
  },
  {
    id: "operations",
    label: "Buyurtmalar",
    items: [
      {
        label: "Buyurtmalar",
        icon: "receipt",
        href: "/admin/orders",
        permission: "ORDER_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
        matchPrefix: "/admin/orders",
      },
      {
        label: "Sayt va bot buyurtmalari",
        icon: "globe",
        href: "/admin/online-orders",
        permission: "ONLINE_ORDER_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
        featureCode: "WEB_ORDERS",
      },
      {
        label: "Oshxona monitoringi",
        icon: "flame",
        href: "/admin/kitchen-monitor",
        permission: "KITCHEN_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
        featureCode: "KITCHEN_DISPLAY",
      },
      {
        label: "Kuryerlar",
        icon: "truck",
        href: "/admin/couriers",
        permission: "COURIER_MANAGE",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
        featureCode: "DELIVERY",
      },
    ],
  },
  {
    id: "menu-marketing",
    label: "Menyu va aksiyalar",
    items: [
      {
        label: "Mahsulotlar",
        icon: "utensils",
        href: "/admin/products",
        permission: "MENU_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
        matchPrefix: "/admin/products",
      },
      {
        label: "Kategoriyalar",
        icon: "folder",
        href: "/admin/categories",
        permission: "MENU_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Qo'shimchalar",
        icon: "plusCircle",
        href: "/admin/modifiers",
        permission: "MENU_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Bosh sahifa va aksiyalar",
        icon: "megaphone",
        href: "/admin/homepage",
        permission: "HOMEPAGE_MANAGE",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
        featureCode: "CUSTOMER_WEB",
      },
    ],
  },
  {
    id: "customers-channels",
    label: "Mijozlar va Telegram",
    items: [
      {
        label: "Mijozlar",
        icon: "user",
        href: "/admin/customers",
        permission: "CUSTOMER_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
        featureCode: "CUSTOMER_WEB",
      },
      {
        label: "Telegram",
        icon: "chart",
        href: "/admin/telegram",
        permission: "CUSTOMER_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
        featureCode: "TELEGRAM_ORDERS",
      },
      {
        label: "Reklama natijalari",
        icon: "megaphone",
        href: "/admin/telegram/campaigns",
        permission: "HOMEPAGE_MANAGE",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Telegram xabar xatolari",
        icon: "bell",
        href: "/admin/notifications",
        permission: "NOTIFICATION_MANAGE",
        roles: ["SUPER_ADMIN"],
      },
    ],
  },
  {
    id: "cash",
    label: "Moliya",
    items: [
      {
        label: "Smenalar",
        icon: "clock",
        href: "/admin/shifts",
        matchPrefix: "/admin/shifts",
        // 4-bosqichda qo'shilgan permission — `SHIFT_VIEW_OWN` dan farqli,
        // butun filial smenalarini ko'rish huquqini beradi.
        permission: "SHIFT_VIEW_BRANCH",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "To'lovlar",
        icon: "wallet",
        href: "/admin/payments",
        permission: "PAYMENT_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
      },
      {
        label: "Cheklar",
        icon: "scroll",
        href: "/admin/receipts",
        permission: "RECEIPT_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
      },
      {
        label: "Xarajatlar",
        icon: "arrowDown",
        href: "/admin/expenses",
        permission: "REPORT_EXPENSES_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
      },
      /*
       * Savdo hisoboti SHU guruhda: u pul oqimining bir qismi va
       * o'zi uchun alohida guruh ochishga arzimaydi. Ilgari u yakka
       * elementli "Hisobotlar" guruhi edi, ya'ni yon panelda bitta
       * havola uchun butun sarlavha band qilinardi.
       */
      {
        label: "Hisobotlar",
        icon: "chart",
        href: "/admin/reports",
        permission: "REPORT_SALES_VIEW",
        anyPermissions: [
          "REPORT_PRODUCTS_VIEW",
          "REPORT_EMPLOYEES_VIEW",
          "REPORT_EXPENSES_VIEW",
        ],
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER", "ACCOUNTANT"],
      },
    ],
  },
  {
    id: "inventory",
    label: "Ombor",
    items: [
      {
        label: "Zaxira",
        icon: "boxes",
        href: "/admin/inventory",
        permission: "INVENTORY_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
        featureCode: "INVENTORY",
      },
      {
        label: "Retseptlar",
        icon: "book",
        href: "/admin/recipes",
        permission: "RECIPE_MANAGE",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
        featureCode: "INVENTORY",
      },
      {
        label: "Yetkazib beruvchilar",
        icon: "inbox",
        href: "/admin/suppliers",
        permission: "INVENTORY_VIEW",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
        featureCode: "INVENTORY",
      },
    ],
  },
  {
    id: "branches",
    label: "Filiallar va qurilmalar",
    items: [
      {
        label: "Filiallar",
        icon: "building",
        href: "/admin/branches",
        permission: "BRANCH_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
        matchPrefix: "/admin/branches",
      },
      {
        label: "Desktop qurilmalar",
        icon: "monitor",
        href: "/admin/devices",
        permission: "DEVICE_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Televizorlar",
        icon: "monitor",
        href: "/admin/tv-devices",
        permission: "DEVICE_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Printerlar",
        icon: "printer",
        href: "/admin/printers",
        permission: "RECEIPT_PRINT",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
      },
      {
        label: "Chop etish sozlamalari",
        icon: "receipt",
        href: "/admin/print-settings",
        permission: "RECEIPT_PRINT",
        roles: ["SUPER_ADMIN", "BRANCH_MANAGER"],
      },
    ],
  },
  {
    id: "people",
    label: "Jamoa",
    items: [
      {
        label: "Xodimlar",
        icon: "users",
        href: "/admin/staff",
        permission: "STAFF_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
        matchPrefix: "/admin/staff",
      },
      {
        label: "Rollar va ruxsatlar",
        icon: "shield",
        href: "/admin/roles",
        permission: "ROLE_VIEW",
        roles: ["SUPER_ADMIN", "ADMIN", "BRANCH_MANAGER"],
      },
    ],
  },
  {
    id: "system",
    label: "Tizim",
    items: [
      {
        // Kill switch va cheklovlar — faqat SUPER_ADMIN.
        label: "Restoran sozlamalari",
        icon: "filter",
        href: "/admin/settings",
        permission: "SETTING_MANAGE",
        roles: ["SUPER_ADMIN"],
      },
      {
        // Jurnal global — faqat SUPER_ADMIN ko'radi (AuditLog da branchId yo'q).
        label: "Audit jurnali",
        icon: "clipboard",
        href: "/admin/audit",
        permission: "AUDIT_VIEW",
        roles: ["SUPER_ADMIN"],
      },
      {
        label: "Tizim holati",
        icon: "chart",
        href: "/admin/system-health",
        permission: "SYSTEM_HEALTH_VIEW",
        roles: ["SUPER_ADMIN"],
      },
    ],
  },
];

/**
 * Foydalanuvchi ruxsatiga qarab menyuni filtrlaydi.
 * Bo'sh qolgan guruh butunlay olib tashlanadi.
 */
export function resolveAdminNav(user: AuthUser | null): AdminNavGroup[] {
  if (!user) {
    return [];
  }

  return adminNavGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (
          !hasPermission(user, item.permission) &&
          !item.anyPermissions?.some((permission) =>
            hasPermission(user, permission),
          )
        ) {
          return false;
        }

        if (item.featureCode && user.tenantFeatures &&
            !user.tenantFeatures.includes(item.featureCode)) {
          return false;
        }

        if (item.href.startsWith("/admin")) {
          // Admin route access is permission-first so custom roles can use
          // their explicitly granted workspace permissions. The `roles`
          // field remains metadata for built-in-role documentation; applying
          // it here would make the sidebar disagree with the route guard.
          return hasPermission(user, "ADMIN_ACCESS");
        }

        return hasRole(user, item.roles);
      }),
    }))
    .filter((group) => group.items.length > 0);
}

/**
 * Joriy yo'l uchun faol menyu elementini aniqlaydi.
 * `matchPrefix` berilgan bo'lsa, ichki sahifalar ham (`/admin/staff/new`) faol hisoblanadi.
 */
export function isAdminNavItemActive(
  item: AdminNavItem,
  pathname: string,
): boolean {
  if (item.matchPrefix) {
    return (
      pathname === item.matchPrefix ||
      pathname.startsWith(`${item.matchPrefix}/`)
    );
  }

  return pathname === item.href;
}

/** Joriy yo'l joylashgan yuqori darajadagi navigatsiya guruhi. */
export function findAdminNavGroup(pathname: string): AdminNavGroup | null {
  return (
    adminNavGroups.find((group) =>
      group.items.some((item) => isAdminNavItemActive(item, pathname)),
    ) ?? null
  );
}

/**
 * Breadcrumb uchun joriy sahifa nomini topadi.
 */
export function findAdminNavItem(pathname: string): AdminNavItem | null {
  for (const group of adminNavGroups) {
    for (const item of group.items) {
      if (isAdminNavItemActive(item, pathname)) {
        return item;
      }
    }
  }

  return null;
}

/**
 * Branch-scoped rollar — bularga filial TANLAGICHI ko'rsatilmaydi
 * (RBAC JSON core_rules.branch_scoped_roles).
 */
const branchScopedRoles = [
  "ADMIN",
  "BRANCH_MANAGER",
  "CASHIER",
  "WAITER",
  "KITCHEN",
  "COURIER",
];

/**
 * Foydalanuvchi filiallar orasida almasha oladimi.
 * Faqat global scope rollar (SUPER_ADMIN, ACCOUNTANT) uchun `true`.
 */
export function canSwitchBranch(user: AuthUser | null): boolean {
  if (!user) {
    return false;
  }

  if (user.permissions.includes("*")) {
    return true;
  }

  if (user.isGlobalScope !== undefined) {
    return user.isGlobalScope;
  }

  return !user.roles.some((role) => branchScopedRoles.includes(role));
}
