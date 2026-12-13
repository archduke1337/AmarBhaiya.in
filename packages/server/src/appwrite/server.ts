import "server-only";

import { Client, Account, TablesDB, Storage, Users } from "node-appwrite";
import { cookies } from "next/headers";
import { APPWRITE_CONFIG } from "./config";

// ── Session Client ──────────────────────────────────────────────────────────
// Used for authenticated requests on behalf of the current user.
// Creates a NEW client per request — never share between requests.

export async function createSessionClient() {
  const client = new Client()
    .setEndpoint(APPWRITE_CONFIG.endpoint)
    .setProject(APPWRITE_CONFIG.projectId);

  const cookieStore = await cookies();
  const session = cookieStore.get(APPWRITE_CONFIG.sessionCookieName);

  if (!session || !session.value) {
    throw new Error("No session");
  }

  client.setSession(session.value);

  return {
    get account() {
      return new Account(client);
    },
    get tablesDB() {
      return new TablesDB(client);
    },
    get storage() {
      return new Storage(client);
    },
  };
}

export async function createPublicClient() {
  const client = new Client()
    .setEndpoint(APPWRITE_CONFIG.endpoint)
    .setProject(APPWRITE_CONFIG.projectId);

  return {
    get account() {
      return new Account(client);
    },
  };
}

// ── Admin Client ────────────────────────────────────────────────────────────
// Used for privileged operations: creating accounts, managing labels, webhooks.
// Uses API key — NEVER expose to client-side code.
// Singleton pattern — reuse across calls.

let _adminClient: Client | null = null;

function getAdminClient(): Client {
  if (!_adminClient) {
    const apiKey = process.env.APPWRITE_API_KEY;
    if (!apiKey) {
      // During `next build` (prerender phase) Vercel/Turbo may not have passed
      // the server-only env yet, or local dummy builds. Don't crash the
      // build — return a client with a placeholder key; downstream
      // `safeList*` helpers will catch fetch failures and return empty data.
      if (process.env.NEXT_PHASE === "phase-production-build") {
        console.warn("[Appwrite] APPWRITE_API_KEY missing during build — using placeholder client");
        _adminClient = new Client()
          .setEndpoint(APPWRITE_CONFIG.endpoint)
          .setProject(APPWRITE_CONFIG.projectId)
          .setKey("build-placeholder-key");
        return _adminClient;
      }
      throw new Error(
        "Missing APPWRITE_API_KEY environment variable. " +
        "Server-side operations require an Appwrite API key."
      );
    }
    _adminClient = new Client()
      .setEndpoint(APPWRITE_CONFIG.endpoint)
      .setProject(APPWRITE_CONFIG.projectId)
      .setKey(apiKey);
  }
  return _adminClient;
}

export async function createAdminClient() {
  const client = getAdminClient();

  return {
    get account() {
      return new Account(client);
    },
    get tablesDB() {
      return new TablesDB(client);
    },
    get storage() {
      return new Storage(client);
    },
    get users() {
      return new Users(client);
    },
  };
}
