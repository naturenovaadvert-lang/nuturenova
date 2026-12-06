// GIG Logistics adapter. Folders/files starting with "_" are not deployed as
// Vercel routes, so this is a private helper for the functions in /api.
//
// !! Everything marked PLACEHOLDER is a guess. I could not read GIG's API docs
// !! (https://dev-thirdpartynode.theagilitysystems.com/docs/ was not reachable
// !! from my tools). Confirm each endpoint path, request body and response
// !! field with GIG, then edit ONLY this file. The rest of the code uses the
// !! normalised shapes returned by the exported functions below.
//
// Env vars:
//   GIG_BASE_URL        e.g. the test or production base URL from GIG
//   GIG_USERNAME, GIG_PASSWORD
//   GIG_SENDER_NAME, GIG_SENDER_PHONE, GIG_SENDER_ADDRESS, GIG_SENDER_STATE
//   GIG_MOCK=1          fake stations and a flat-ish rate (ignored in production)
import process from "node:process";
import { PRODUCT_PRICES } from "../../src/constants/product-pricing.js";
import {
  DEFAULT_ITEM_WEIGHT_KG,
  NIGERIAN_STATES,
  PRODUCT_WEIGHTS_KG,
} from "../../src/constants/delivery.js";

export class GigError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

const ENDPOINTS = {
  login: "/login", // PLACEHOLDER
  stations: "/servicecentres", // PLACEHOLDER
  price: "/price", // PLACEHOLDER
  capture: "/captureshipment", // PLACEHOLDER
};

const isMock = () =>
  process.env.GIG_MOCK === "1" && process.env.VERCEL_ENV !== "production";

/* ---- Auth ------------------------------------------------------------ */
let tokenCache = { value: "", expiresAt: 0 };

const getToken = async () => {
  if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;
  const { GIG_BASE_URL, GIG_USERNAME, GIG_PASSWORD } = process.env;
  if (!GIG_BASE_URL || !GIG_USERNAME || !GIG_PASSWORD) {
    throw new GigError("GIG Logistics is not configured.", 503);
  }
  const res = await fetch(`${GIG_BASE_URL}${ENDPOINTS.login}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // PLACEHOLDER field names
    body: JSON.stringify({ username: GIG_USERNAME, password: GIG_PASSWORD }),
  });
  const body = await res.json().catch(() => ({}));
  const token = body?.data?.token ?? body?.token; // PLACEHOLDER
  if (!res.ok || !token) throw new GigError("GIG Logistics login failed.");
  tokenCache = { value: token, expiresAt: Date.now() + 50 * 60 * 1000 };
  return token;
};

const gigFetch = async (path, { method = "GET", body } = {}) => {
  const token = await getToken();
  const res = await fetch(`${process.env.GIG_BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new GigError(json?.message || "GIG Logistics request failed.");
  return json;
};

/* ---- Stations -------------------------------------------------------- */
const STATION_TTL_MS = 6 * 60 * 60 * 1000;
const stationCache = new Map();

// PLACEHOLDER: map GIG's raw station object to ours.
const normalizeStation = (raw, state) => ({
  id: String(raw.id ?? raw.stationId ?? raw.code),
  name: String(raw.name ?? raw.stationName),
  address: String(raw.address ?? ""),
  city: String(raw.city ?? ""),
  state,
});

export async function listStations(state) {
  if (!NIGERIAN_STATES.includes(state)) throw new GigError("Unknown state.", 400);

  if (isMock()) {
    return [1, 2].map((n) => ({
      id: `mock-${state}-${n}`,
      name: `GIG Experience Centre ${n} (${state})`,
      address: `${n} Sample Road, ${state}`,
      city: state,
      state,
    }));
  }

  const cached = stationCache.get(state);
  if (cached && Date.now() - cached.at < STATION_TTL_MS) return cached.list;

  // PLACEHOLDER: query shape and response path
  const json = await gigFetch(`${ENDPOINTS.stations}?state=${encodeURIComponent(state)}`);
  const rows = Array.isArray(json?.data) ? json.data : [];
  const list = rows.map((row) => normalizeStation(row, state));
  stationCache.set(state, { at: Date.now(), list });
  return list;
}

/* ---- Quote ----------------------------------------------------------- */
export function sanitizeCartItems(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) {
    throw new GigError("Your cart is empty or invalid.", 400);
  }
  const quantities = new Map();
  for (const item of raw) {
    const productId = typeof item?.productId === "string" ? item.productId.slice(0, 80) : "";
    const quantity = Number(item?.quantity);
    if (!PRODUCT_PRICES[productId] || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new GigError("Your cart contains an invalid product or quantity.", 400);
    }
    quantities.set(productId, Math.min(99, (quantities.get(productId) ?? 0) + quantity));
  }
  return Array.from(quantities, ([productId, quantity]) => ({ productId, quantity }));
}

const parcelFromItems = (items) =>
  items.reduce(
    (acc, { productId, quantity }) => ({
      weightKg: acc.weightKg + (PRODUCT_WEIGHTS_KG[productId] ?? DEFAULT_ITEM_WEIGHT_KG) * quantity,
      declaredValue: acc.declaredValue + PRODUCT_PRICES[productId].price * quantity,
    }),
    { weightKg: 0, declaredValue: 0 }
  );

// Returns { station, shippingNaira }. Always validates the station against the
// server-side list, so a client cannot invent a station id or a fee.
export async function quotePickup({ state, stationId, items }) {
  const stations = await listStations(state);
  const station = stations.find((entry) => entry.id === stationId);
  if (!station) throw new GigError("That pickup office is not available.", 400);

  const { weightKg, declaredValue } = parcelFromItems(items);

  if (isMock()) {
    return { station, shippingNaira: 2500 + 700 * Math.max(0, Math.ceil(weightKg) - 1) };
  }

  const json = await gigFetch(ENDPOINTS.price, {
    method: "POST",
    // PLACEHOLDER body
    body: {
      senderState: process.env.GIG_SENDER_STATE,
      receiverStationId: station.id,
      weight: Math.ceil(weightKg),
      declaredValue,
    },
  });
  const fee = Number(json?.data?.price ?? json?.price); // PLACEHOLDER path
  if (!Number.isFinite(fee) || fee < 0) throw new GigError("GIG returned an invalid rate.");
  return { station, shippingNaira: Math.round(fee) };
}

/* ---- Shipment (call only after payment is confirmed) ------------------ */
export async function createPickupShipment({ reference, station, receiver, items }) {
  if (isMock()) return { waybill: `MOCK-${reference}` };

  const { weightKg, declaredValue } = parcelFromItems(items);
  const json = await gigFetch(ENDPOINTS.capture, {
    method: "POST",
    // PLACEHOLDER body. Pass the Paystack reference as GIG's customer reference
    // if they support one, so a repeat call can be detected on their side.
    body: {
      reference,
      sender: {
        name: process.env.GIG_SENDER_NAME,
        phone: process.env.GIG_SENDER_PHONE,
        address: process.env.GIG_SENDER_ADDRESS,
      },
      receiver: { ...receiver, stationId: station.id },
      weight: Math.ceil(weightKg),
      declaredValue,
      items: items.map(({ productId, quantity }) => ({ productId, quantity })),
    },
  });
  const waybill = json?.data?.waybill ?? json?.waybill; // PLACEHOLDER path
  if (!waybill) throw new GigError("GIG did not return a waybill.");
  return { waybill: String(waybill) };
}
