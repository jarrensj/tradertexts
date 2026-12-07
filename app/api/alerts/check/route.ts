import { headers } from "next/headers";
import { checkPriceAlerts } from "@/lib/price-alerts";

/**
 * Checks pending price alerts and texts the ones that went off. Vercel Cron
 * calls this every minute (vercel.json) with "Authorization: Bearer
 * <CRON_SECRET>"; anything else is refused.
 */
export async function GET() {
  const cronSecret = process.env.CRON_SECRET;
  const authorization = (await headers()).get("authorization");
  if (!cronSecret || authorization !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    return Response.json(await checkPriceAlerts());
  } catch (error) {
    console.error("Checking price alerts failed", error);
    return new Response("Failed", { status: 500 });
  }
}
