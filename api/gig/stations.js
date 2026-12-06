import { GigError, listStations } from "../_lib/gig.js";

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed." });
  }
  try {
    const state = typeof request.query?.state === "string" ? request.query.state : "";
    const stations = await listStations(state);
    response.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
    return response.status(200).json({ stations });
  } catch (error) {
    const status = error instanceof GigError ? error.status : 502;
    return response.status(status).json({
      error: error instanceof GigError ? error.message : "Could not load pickup offices.",
    });
  }
}
