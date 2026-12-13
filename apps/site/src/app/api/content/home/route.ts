import { NextResponse } from "next/server";

import { getHomePageContent } from "@amarbhaiya/server/appwrite/marketing-content";

export const runtime = "nodejs";
export const revalidate = 3600;

export async function GET() {
  try {
    const content = await getHomePageContent();
    return NextResponse.json(content, {
      headers: {
        "cache-control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
      },
    });
  } catch (error) {
    console.error("[Content Home API]", error);
    return NextResponse.json(
      { error: "Failed to fetch homepage content." },
      { status: 500 }
    );
  }
}
