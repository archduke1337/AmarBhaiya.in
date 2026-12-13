#!/usr/bin/env node

/**
 * orphan-sweep.mjs — READ-ONLY storage orphan report (DB-06 follow-up).
 *
 * Compares files present in each Appwrite bucket against file IDs
 * referenced from database rows (and user prefs for avatars), then
 * prints:
 *   - files with no reference ("orphans" — review before any deletion)
 *   - referenced IDs with no file behind them ("missing")
 *
 * This script never deletes or mutates anything. Run it, review the
 * report by hand, and only then remove confirmed orphans in the
 * Appwrite Console.
 *
 * Usage:
 *   node tooling/scripts/orphan-sweep.mjs
 *
 * Requires NEXT_PUBLIC_APPWRITE_ENDPOINT, NEXT_PUBLIC_APPWRITE_PROJECT_ID
 * and APPWRITE_API_KEY (loaded from apps/web/.env.local / .env).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { Client, Query, Storage, TablesDB, Users } from "node-appwrite";
import { config } from "dotenv";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
for (const environmentFile of [
  process.env.DOTENV_CONFIG_PATH,
  path.join(repositoryRoot, "apps", "web", ".env.local"),
  path.join(repositoryRoot, "apps", "web", ".env"),
].filter(Boolean)) {
  config({ path: environmentFile });
}

const ENDPOINT = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT;
const PROJECT_ID = process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID;
const API_KEY = process.env.APPWRITE_API_KEY;
const DB = process.env.NEXT_PUBLIC_APPWRITE_DATABASE_ID || "amarbhaiya_db";

if (!ENDPOINT || !PROJECT_ID || !API_KEY) {
  console.error(
    "❌ Missing NEXT_PUBLIC_APPWRITE_ENDPOINT / NEXT_PUBLIC_APPWRITE_PROJECT_ID / APPWRITE_API_KEY."
  );
  process.exit(1);
}

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const db = new TablesDB(client);
const storage = new Storage(client);
const users = new Users(client);

// bucketId -> [{ table, fields[] }] whose values reference files there.
const BUCKET_REFERENCES = {
  course_thumbnails: [
    { table: "courses", fields: ["thumbnailId", "thumbnailFileId"] },
    { table: "standalone_resources", fields: ["thumbnailId"] },
  ],
  course_videos: [{ table: "lessons", fields: ["videoFileId"] }],
  course_resources: [{ table: "resources", fields: ["fileId"] }],
  resource_files: [{ table: "standalone_resources", fields: ["fileId"] }],
  certificates: [{ table: "certificates", fields: ["fileId"] }],
  // Avatars are referenced from Auth user prefs (prefs.avatarFileId),
  // not from a table row — collected separately below.
  user_avatars: [],
  // Blog images are referenced (if at all) from markdown/URLs in post
  // content, not from a file-ID column — every file will look orphaned
  // here. Treat blog_images results as informational only.
  blog_images: [],
};

const PAGE_SIZE = 100;
const MAX_ROWS_PER_TABLE = 10000;

async function listAllFiles(bucketId) {
  const files = [];
  let offset = 0;
  while (true) {
    const page = await storage.listFiles({
      bucketId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    files.push(...page.files);
    if (page.files.length < PAGE_SIZE) break;
    offset += page.files.length;
  }
  return files;
}

async function listAllRows(tableId) {
  const rows = [];
  let offset = 0;
  while (rows.length < MAX_ROWS_PER_TABLE) {
    const page = await db.listRows({
      databaseId: DB,
      tableId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    rows.push(...page.rows);
    if (page.rows.length < PAGE_SIZE) break;
    offset += page.rows.length;
  }
  if (rows.length >= MAX_ROWS_PER_TABLE) {
    console.warn(`  ⚠️  ${tableId}: stopped at ${MAX_ROWS_PER_TABLE} rows (cap)`);
  }
  return rows;
}

async function collectReferencedAvatarIds() {
  const ids = new Set();
  let offset = 0;
  while (true) {
    const page = await users.list({
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    for (const user of page.users) {
      const avatarFileId = user.prefs?.avatarFileId;
      if (typeof avatarFileId === "string" && avatarFileId) ids.add(avatarFileId);
    }
    if (page.users.length < PAGE_SIZE) break;
    offset += page.users.length;
  }
  return ids;
}

async function collectReferencedIds(bucketId) {
  const ids = new Set();
  for (const { table, fields } of BUCKET_REFERENCES[bucketId] ?? []) {
    let rows;
    try {
      rows = await listAllRows(table);
    } catch (error) {
      console.warn(`  ⚠️  could not list ${table}: ${error.message}`);
      continue;
    }
    for (const row of rows) {
      for (const field of fields) {
        const value = row[field];
        if (typeof value === "string" && value.trim()) ids.add(value.trim());
      }
    }
  }
  if (bucketId === "user_avatars") {
    try {
      for (const id of await collectReferencedAvatarIds()) ids.add(id);
    } catch (error) {
      console.warn(`  ⚠️  could not list users for avatars: ${error.message}`);
    }
  }
  return ids;
}

async function main() {
  console.log("\n🧹 amarbhaiya.in — storage orphan sweep (read-only)\n");
  console.log(`   Endpoint: ${ENDPOINT}`);
  console.log(`   Project:  ${PROJECT_ID}   Database: ${DB}\n`);

  let orphanTotal = 0;
  let missingTotal = 0;

  for (const bucketId of Object.keys(BUCKET_REFERENCES)) {
    let files;
    try {
      files = await listAllFiles(bucketId);
    } catch (error) {
      console.warn(`⚠️  ${bucketId}: could not list files (${error.message}) — skipped\n`);
      continue;
    }
    const presentIds = new Set(files.map((file) => file.$id));
    const referencedIds = await collectReferencedIds(bucketId);

    const orphans = files.filter((file) => !referencedIds.has(file.$id));
    const missing = [...referencedIds].filter((id) => !presentIds.has(id));
    orphanTotal += orphans.length;
    missingTotal += missing.length;

    console.log(
      `📦 ${bucketId}: ${files.length} files, ${referencedIds.size} referenced ids, ` +
        `${orphans.length} unreferenced, ${missing.length} missing`
    );

    if (orphans.length > 0) {
      const shown = orphans.slice(0, 50);
      for (const file of shown) {
        console.log(`   orphan  ${file.$id}  ${file.name ?? ""} (${file.sizeOriginal ?? "?"} bytes)`);
      }
      if (orphans.length > shown.length) {
        console.log(`   … and ${orphans.length - shown.length} more`);
      }
    }
    for (const id of missing.slice(0, 50)) {
      console.log(`   MISSING ${id} (referenced but no file in bucket)`);
    }
    if (missing.length > 50) console.log(`   … and ${missing.length - 50} more missing`);
    console.log("");
  }

  console.log("✨ Sweep complete (nothing was deleted).");
  console.log(`   Unreferenced files: ${orphanTotal}`);
  console.log(`   Referenced-but-missing ids: ${missingTotal}`);
  console.log(
    "   Review manually before deleting anything — blog_images and any\n" +
      "   externally-linked files cannot be proven orphaned by id matching."
  );
}

main().catch((error) => {
  console.error("❌ orphan-sweep failed:", error.message);
  process.exit(1);
});
