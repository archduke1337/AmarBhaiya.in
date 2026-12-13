import { NextResponse } from "next/server";

import { getApiUser } from "@amarbhaiya/server/appwrite/api-auth";

export async function GET() {
  const user = await getApiUser();
  return NextResponse.json({ authenticated: Boolean(user) });
}
