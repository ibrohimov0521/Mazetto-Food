import { Injectable, Logger } from "@nestjs/common";
import { RedisCacheService } from "../../cache/redis-cache.service";
import {
  isWithinTashkent,
  tashkentViewbox,
} from "../customers/tashkent-bounds";

/*
 * Nominatim proxy.
 *
 * NIMA UCHUN BRAUZERDAN TO'G'RIDAN-TO'G'RI EMAS (QueenFood tajribasi):
 *
 * 1. Nominatim IP bo'yicha rate limit qo'yadi. Bitta ofis NAT ortidan
 *    chiqadi, ya'ni bir necha xodim = bitta IP = darhol 429.
 * 2. Kesh bo'lmaydi — bir xil manzil qayta-qayta so'raladi.
 * 3. Mijoz koordinatalari uchinchi tomonga to'g'ridan-to'g'ri oqadi.
 * 4. Self-hosted geocoder'ga o'tish uchun frontend relizi kerak bo'lardi;
 *    proxy bo'lsa `NOMINATIM_URL` ni almashtirish yetadi.
 */

const REQUEST_TIMEOUT_MS = 5_000;

/*
 * Manzillar ko'chmaydi, shuning uchun reverse uzoq keshlanadi.
 * Qidiruv natijalari o'zgarishi mumkin (yangi obyektlar), TTL qisqaroq.
 */
const REVERSE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 kun
const SEARCH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 kun

/*
 * Kesh kaliti koordinatani 4 kasrgacha yaxlitlaydi — bu ~11 metr. Xaritada
 * qo'l bilan tanlangan qo'shni nuqtalar bitta kalitga tushadi, ya'ni bir bino
 * atrofidagi o'nlab bosish bitta so'rovga aylanadi.
 */
const KEY_PRECISION = 4;

const SUPPORTED_LANGS = ["uz", "ru", "en"] as const;
type Lang = (typeof SUPPORTED_LANGS)[number];

/*
 * Nominatim `state` maydonini `accept-language` ga tarjima qiladi, shuning
 * uchun regex UCHALA tilni ham ushlashi kerak. "Toshkent viloyati" shahar
 * emas — u yerga yetkazib berilmaydi.
 */
const REGION_PATTERN = /viloyat|область|region/i;

export type ReverseResult = {
  /** Bo'sh satr = geokoder javob bermadi (fail-open). */
  label: string;
  inCity: boolean;
  /** Nominatim binoni aniq tanisa qaytadi; taxminiy raqam yasalmaydi. */
  houseNumber?: string;
};

export type SearchResult = {
  label: string;
  latitude: number;
  longitude: number;
};

type NominatimAddress = {
  country_code?: string;
  state?: string;
  county?: string;
  city?: string;
  town?: string;
  suburb?: string;
  neighbourhood?: string;
  quarter?: string;
  road?: string;
  pedestrian?: string;
  footway?: string;
  residential?: string;
  building?: string;
  house_number?: string;
};

@Injectable()
export class GeocodingService {
  private readonly logger = new Logger(GeocodingService.name);

  constructor(private readonly cache: RedisCacheService) {}

  async readiness(): Promise<"ready" | "degraded"> {
    const base = this.baseUrl();
    if (!base) return "degraded";
    try {
      const response = await fetch(base, {
        method: "HEAD",
        redirect: "error",
        signal: AbortSignal.timeout(3_000),
        headers: { "User-Agent": "MAZETTO-Food/health" },
      });
      return response.status < 500 ? "ready" : "degraded";
    } catch {
      return "degraded";
    }
  }

  async reverse(
    latitude: number,
    longitude: number,
    lang: string,
  ): Promise<ReverseResult> {
    const base = this.baseUrl();
    if (!base) return { label: "", inCity: isWithinTashkent(latitude, longitude) };
    const language = normalizeLang(lang);
    const key = `geo:rev:${language}:${latitude.toFixed(KEY_PRECISION)}:${longitude.toFixed(KEY_PRECISION)}`;

    const cached = await this.cache.getJson<ReverseResult>(key);
    if (cached) {
      return cached;
    }

    const url = new URL("/reverse", base);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    url.searchParams.set("accept-language", language);
    url.searchParams.set("zoom", "18");

    const payload = await this.request<{
      display_name?: string;
      address?: NominatimAddress;
    }>(url);

    /*
     * FAIL-OPEN, MAJBURIY.
     *
     * Chaqiruvchi allaqachon quti tekshiruvidan o'tgan (`isWithinTashkent`),
     * shuning uchun geokoder ishlamay qolishi buyurtmani BLOKLAMASLIGI kerak
     * — u faqat "manzil yorlig'i yo'q" holatiga tushishi mumkin.
     *
     * Bu natija KESHLANMAYDI: aks holda bir daqiqalik uzilish 30 kunga
     * muzlab qolardi.
     */
    if (!payload) {
      return { label: "", inCity: true };
    }

    const address = payload.address ?? {};
    const inCity =
      (address.country_code ?? "").toLowerCase() === "uz" &&
      !REGION_PATTERN.test(address.state ?? "") &&
      !REGION_PATTERN.test(address.county ?? "");

    const result: ReverseResult = {
      label: compactAddressLabel(address, payload.display_name),
      inCity,
      ...(address.house_number?.trim()
        ? { houseNumber: address.house_number.trim() }
        : {}),
    };

    await this.cache.setJson(key, result, REVERSE_TTL_MS);
    return result;
  }

  async search(query: string, lang: string): Promise<SearchResult[]> {
    const base = this.baseUrl();
    if (!base) return [];
    const language = normalizeLang(lang);
    const normalized = query.trim().toLowerCase().replace(/\s+/g, " ");

    if (normalized.length < 3) {
      return [];
    }

    const key = `geo:search:${language}:${normalized}`;
    const cached = await this.cache.getJson<SearchResult[]>(key);
    if (cached) {
      return cached;
    }

    const url = new URL("/search", base);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("q", normalized);
    url.searchParams.set("accept-language", language);
    /*
     * `countrycodes` + `viewbox` + `bounded=1` — qidiruvni Toshkent shahriga
     * qamaydi. Usiz "Navoiy ko'chasi" so'rovi boshqa viloyatdagi ko'chani
     * birinchi o'ringa chiqarardi.
     */
    url.searchParams.set("countrycodes", "uz");
    url.searchParams.set("viewbox", tashkentViewbox());
    url.searchParams.set("bounded", "1");
    url.searchParams.set("limit", "5");

    const payload =
      await this.request<
        Array<{ display_name?: string; lat?: string; lon?: string }>
      >(url);

    // Fail-open: qidiruv ishlamasa bo'sh ro'yxat — foydalanuvchi xaritadan
    // qo'lda tanlay oladi. Keshlanmaydi.
    if (!Array.isArray(payload)) {
      return [];
    }

    const results = payload
      .map((item) => ({
        label: item.display_name?.trim() ?? "",
        latitude: Number(item.lat),
        longitude: Number(item.lon),
      }))
      /*
       * `bounded=1` ga qaramay ikkinchi filtr: Nominatim ba'zan viewbox
       * chekkasidagi natijalarni qaytaradi, va zonadan tashqaridagi natija
       * tanlanganda server baribir rad etadi — uni ko'rsatmagan ma'qul.
       */
      .filter(
        (item) => item.label && isWithinTashkent(item.latitude, item.longitude),
      );

    await this.cache.setJson(key, results, SEARCH_TTL_MS);
    return results;
  }

  private baseUrl(): URL | null {
    try {
      const base = new URL(process.env.NOMINATIM_URL?.trim() || "");
      const host = base.hostname.toLowerCase().replace(/\.$/, "");
      if (!["http:", "https:"].includes(base.protocol) || base.username || base.password ||
          base.pathname !== "/" || base.search || base.hash ||
          host === "nominatim.osm.org" || host === "nominatim.openstreetmap.org") return null;
      return base;
    } catch {
      return null;
    }
  }

  /** Xato bo'lsa `null` — chaqiruvchi fail-open qaror qabul qiladi. */
  private async request<T>(url: URL): Promise<T | null> {
    try {
      const response = await fetch(url, {
        redirect: "error",
        headers: {
          /*
           * Nominatim foydalanish siyosati aniqlanadigan `User-Agent` ni
           * TALAB qiladi. Usiz so'rovlar bloklanadi.
           */
          "User-Agent": "MazettoFood/1.0 (+https://mazettofood.uz)",
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!response.ok) {
        this.logger.warn(`Geocoder ${url.pathname} javobi: ${response.status}`);
        return null;
      }

      return (await response.json()) as T;
    } catch {
      this.logger.warn(`Geocoder ${url.pathname} so'rovi muvaffaqiyatsiz`);
      return null;
    }
  }
}

function compactAddressLabel(
  address: NominatimAddress,
  fallback?: string,
): string {
  const parts = [
    address.road,
    address.pedestrian,
    address.footway,
    address.residential,
    address.building,
    address.house_number,
    address.neighbourhood,
    address.quarter,
    address.suburb,
    address.city,
    address.town,
  ]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));

  const uniqueParts = parts.filter(
    (part, index) =>
      parts.findIndex(
        (candidate) => candidate.toLowerCase() === part.toLowerCase(),
      ) === index,
  );

  if (uniqueParts.length > 0) {
    return uniqueParts.slice(0, 5).join(", ");
  }

  return fallback?.trim() ?? "";
}

function normalizeLang(value: string): Lang {
  const lang = value.trim().toLowerCase().slice(0, 2);
  return (SUPPORTED_LANGS as readonly string[]).includes(lang)
    ? (lang as Lang)
    : "uz";
}
