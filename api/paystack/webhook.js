// Paystack -> POST https://<your-site>/api/paystack/webhook
// Set this URL in the Paystack dashboard (Settings > API Keys & Webhooks).
// The GIG shipment is booked here, not in verify.js, because verify.js runs on
// every page load of the return URL and would book duplicate shipments.
import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import process from "node:process";
import { DELIVERY_PICKUP } from "../../src/constants/delivery.js";
import { createPickupShipment } from "../_lib/gig.js";

// Signature checking needs the exact raw bytes Paystack sent.
export const config = { api: { bodyParser: false } };

const readRawBody = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
};

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).end();
  }
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (!secretKey) return response.status(503).end();

  const raw = await readRawBody(request);
  const expected = crypto.createHmac("sha512", secretKey).update(raw).digest("hex");
  const received = String(request.headers["x-paystack-signature"] ?? "");
  const valid =
    received.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
  if (!valid) return response.status(401).end();

  let event;
  try {
    event = JSON.parse(raw.toString("utf8"));
  } catch {
    return response.status(400).end();
  }
  if (event.event !== "charge.success") return response.status(200).end();

  const data = event.data ?? {};
  const meta = data.metadata ?? {};
  if (data.amount !== Number(meta.expected_amount_kobo)) {
    console.error("Webhook amount mismatch", data.reference);
    return response.status(200).end(); // do not retry a tampered/invalid event
  }
  if (meta.delivery?.method !== DELIVERY_PICKUP) return response.status(200).end();

  try {
    // TODO (dedupe): Paystack can deliver an event more than once. Before this
    // call, check a store (Vercel KV/Redis, your DB) for data.reference and skip
    // if a waybill already exists; save the waybill right after.
    const { waybill } = await createPickupShipment({
      reference: data.reference,
      station: meta.delivery.station,
      receiver: {
        name: meta.shipping?.name,
        phone: meta.shipping?.phone,
        email: data.customer?.email,
      },
      items: meta.items,
    });
    console.log("GIG shipment created", { reference: data.reference, waybill });
    return response.status(200).end();
  } catch (error) {
    console.error("GIG shipment failed", data.reference, error);
    return response.status(500).end(); // Paystack retries on non-200
  }
}
