const connectionError = "Serverga ulanib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.";
const serverError = "Kirish xizmati vaqtincha javob bermayapti. Qayta urinib ko‘ring.";

export function normalizeStaffEmail(value) {
  return value.trim().toLowerCase();
}

export function isStaffEmail(value) {
  const email = normalizeStaffEmail(value);
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export class StaffSessionTakeoverRequired extends Error {
  constructor(sessionTakeoverToken, deviceLabel, signedInAt) {
    super("Bu hisob boshqa qurilmada ochiq.");
    this.sessionTakeoverToken = sessionTakeoverToken;
    this.deviceLabel = deviceLabel;
    this.signedInAt = signedInAt;
  }
}

export async function submitStaffPasswordLogin(baseUrl, email, password, request = fetch, sessionTakeoverToken = "") {
  const identifier = normalizeStaffEmail(email);
  if (!isStaffEmail(identifier)) throw new Error("Ish emailingizni kiriting.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    let response;
    try {
      response = await request(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password, ...(sessionTakeoverToken ? { sessionTakeoverToken } : {}) }),
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      throw new Error(connectionError);
    }

    if (response.status === 400) throw new Error("Email va parolni tekshiring.");
    if (response.status === 401) throw new Error("Email yoki parol noto‘g‘ri.");
    if (response.status === 403) throw new Error("Bu hisob panelga kira olmaydi. Administratorga murojaat qiling.");
    if (response.status === 409) {
      const payload = await response.json().catch(() => null);
      if (payload?.error?.code === "STAFF_SESSION_ALREADY_ACTIVE" || payload?.code === "STAFF_SESSION_ALREADY_ACTIVE") {
        const details = payload.error?.details;
        if (typeof details?.sessionTakeoverToken === "string" &&
            /^\d{10}\.[a-f0-9]{64}$/.test(details.sessionTakeoverToken)) {
          throw new StaffSessionTakeoverRequired(
            details.sessionTakeoverToken,
            typeof details.deviceLabel === "string" ? details.deviceLabel : null,
            typeof details.signedInAt === "string" ? details.signedInAt : null,
          );
        }
        throw new Error("Bu hisob boshqa qurilmada ochiq. Avval o‘sha qurilmadan chiqing. Qurilma qo‘lingizda bo‘lmasa, administratorga murojaat qiling.");
      }
    }
    if (response.status === 429) throw new Error("Urinishlar ko‘payib ketdi. Birozdan keyin qayta urinib ko‘ring.");
    if (!response.ok) throw new Error(serverError);

    const payload = await response.json().catch(() => null);
    if (payload?.success !== true ||
        typeof payload.data?.user?.id !== "string" ||
        !Array.isArray(payload.data.user.roles) ||
        !Array.isArray(payload.data.user.permissions) ||
        typeof payload.data?.tokens?.accessToken !== "string" ||
        typeof payload.data.tokens.tokenType !== "string") {
      throw new Error(serverError);
    }
    return payload.data;
  } finally {
    clearTimeout(timeout);
  }
}
