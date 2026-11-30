// Shared constants and helpers for "Ask for Free Demo" lead requests.

export const DEMO_COURSE_TYPES = {
  "pay-per-hour": "Pay Per Hour",
  "one-to-one": "1-1 Live Course",
  "one-to-all": "1-All Live Course",
};

export const DEMO_REQUEST_STATUSES = [
  "pending",
  "contacted",
  "scheduled",
  "completed",
  "cancelled",
];

export const DEMO_EMAIL_STATUSES = ["pending", "sent", "failed"];

export const DEMO_SOURCE_PAGE_TYPES = {
  "educator-profile": "Educator Profile",
  "one-to-one-course": "1-1 Live Course Details",
  "one-to-all-course": "1-All Live Course Details",
};

// Preferred availability slots (IST), one-hour intervals from 8 AM to 10 PM.
// Keys are stored in the database; labels are used for display/email/CSV.
const formatHour = (hour24) => {
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:00 ${suffix}`;
};

export const DEMO_TIME_SLOTS = Array.from({ length: 14 }, (_, index) => {
  const start = 8 + index;
  const key = `${String(start).padStart(2, "0")}-${String(start + 1).padStart(2, "0")}`;
  return { key, label: `${formatHour(start)} – ${formatHour(start + 1)}` };
});

export const DEMO_TIME_SLOT_KEYS = DEMO_TIME_SLOTS.map((slot) => slot.key);
export const MIN_DEMO_TIME_SLOTS = 3;

const SLOT_LABELS = new Map(DEMO_TIME_SLOTS.map((slot) => [slot.key, slot.label]));

export const getTimeSlotLabel = (key) => SLOT_LABELS.get(key) || key;

// Returns unique, known slot keys in chronological order.
export const normalizeTimeSlots = (slots) => {
  if (!Array.isArray(slots)) return [];
  const unique = new Set(
    slots.map((slot) => (typeof slot === "string" ? slot.trim() : ""))
  );
  return DEMO_TIME_SLOT_KEYS.filter((key) => unique.has(key));
};

/**
 * Normalises a WhatsApp number to E.164.
 * - Indian mobile numbers: 10 digits starting 6-9, optionally prefixed by
 *   +91 / 91 / 0 → "+91XXXXXXXXXX".
 * - International numbers must start with "+" followed by 8-15 digits.
 * Returns null when the number is not valid.
 */
export const normalizeWhatsappNumber = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!raw || raw.length > 25) return null;
  if (!/^\+?[\d\s\-().]+$/.test(raw)) return null;

  const hasPlus = raw.startsWith("+");
  const digits = raw.replace(/\D/g, "");

  let national = null;
  if (digits.length === 10) national = digits;
  else if (digits.length === 11 && digits.startsWith("0")) national = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith("91")) national = digits.slice(2);

  if (national && (!hasPlus || digits.startsWith("91"))) {
    return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
  }

  if (hasPlus && /^[1-9]\d{7,14}$/.test(digits)) {
    return digits.startsWith("91") ? null : `+${digits}`;
  }

  return null;
};

export const buildWhatsappLink = (e164Number) =>
  `https://wa.me/${String(e164Number || "").replace(/\D/g, "")}`;

export { escapeRegex } from "./regex.js";

export const formatIstDateTime = (date) =>
  new Date(date).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }) + " IST";

// IST calendar day (YYYY-MM-DD), used for the duplicate-submission key.
export const getIstDayKey = (date = new Date()) =>
  new Date(date).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export const getDemoNotificationRecipients = () =>
  (process.env.DEMO_REQUEST_NOTIFICATION_EMAIL || "facultypedia02@gmail.com")
    .split(",")
    .map((email) => email.trim())
    .filter(Boolean);

export const getWebBaseUrl = () =>
  (process.env.NEXT_PUBLIC_WEB_URL || "https://www.facultypedia.com")
    .trim()
    .replace(/\/+$/, "");

const buildAllowedSourceHosts = () => {
  const hosts = new Set([
    "facultypedia.com",
    "www.facultypedia.com",
    "localhost",
    "127.0.0.1",
  ]);
  [process.env.NEXT_PUBLIC_WEB_URL, ...(process.env.CORS_ALLOWED_ORIGINS || "").split(",")]
    .map((entry) => (entry || "").trim())
    .filter(Boolean)
    .forEach((entry) => {
      try {
        hosts.add(new URL(entry).hostname.toLowerCase());
      } catch {
        // ignore malformed entries
      }
    });
  return hosts;
};

// The env-derived host set is static after startup, so build it once.
let allowedSourceHosts = null;
const getAllowedSourceHosts = () => {
  if (!allowedSourceHosts) allowedSourceHosts = buildAllowedSourceHosts();
  return allowedSourceHosts;
};

/**
 * Accepts the client-reported page URL only when it points to one of our own
 * web hosts; otherwise falls back to the canonical URL built on the server.
 */
export const resolveSourcePageUrl = (clientUrl, canonicalUrl) => {
  if (typeof clientUrl === "string" && clientUrl.length <= 500) {
    try {
      const parsed = new URL(clientUrl);
      if (
        ["http:", "https:"].includes(parsed.protocol) &&
        getAllowedSourceHosts().has(parsed.hostname.toLowerCase())
      ) {
        parsed.hash = "";
        return parsed.toString();
      }
    } catch {
      // fall through to canonical URL
    }
  }
  return canonicalUrl;
};
