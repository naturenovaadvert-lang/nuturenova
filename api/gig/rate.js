import { GigError, quotePickup, sanitizeCartItems } from "../_lib/gig.js";

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ error: "Method not allowed." });
  }
  try {
    const { state, stationId, items } = request.body ?? {};
    const quote = await quotePickup({
      state: typeof state === "string" ? state : "",
      stationId: typeof stationId === "string" ? stationId : "",
      items: sanitizeCartItems(items),
    });
    return response.status(200).json({ shippingNaira: quote.shippingNaira });
  } catch (error) {
    const status = error instanceof GigError ? error.status : 502;
    return response.status(status).json({
      error: error instanceof GigError ? error.message : "Could not calculate shipping.",
    });
  }
}
