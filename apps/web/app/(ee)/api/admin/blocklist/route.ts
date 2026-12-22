import { withAdmin } from "@/lib/auth";
import {
  addToList,
  EDITABLE_LIST_KEYS,
  getList,
  removeFromList,
} from "@/lib/edge-config/admin-lists";
import { NextResponse } from "next/server";
import { z } from "zod";

const bodySchema = z.object({
  key: z.enum(EDITABLE_LIST_KEYS),
  value: z.string().trim().min(1).max(255),
});

const parse = async (req: Request) => {
  const result = bodySchema.safeParse(await req.json().catch(() => null));
  return result.success ? result.data : null;
};

const invalid = () =>
  NextResponse.json(
    { error: "Expected { key: <list name>, value: <non-empty string> }" },
    { status: 400 },
  );

// GET /api/admin/blocklist - every editable list, straight from the store
export const GET = withAdmin(async () => {
  const lists = Object.fromEntries(
    await Promise.all(
      EDITABLE_LIST_KEYS.map(async (key) => [key, await getList(key)]),
    ),
  );
  return NextResponse.json(lists);
});

// POST /api/admin/blocklist { key, value } - add an entry
export const POST = withAdmin(async ({ req }) => {
  const body = await parse(req);
  if (!body) return invalid();
  const { key, value } = body;
  return NextResponse.json({ key, entries: await addToList(key, value) });
});

// DELETE /api/admin/blocklist { key, value } - remove an entry
export const DELETE = withAdmin(async ({ req }) => {
  const body = await parse(req);
  if (!body) return invalid();
  const { key, value } = body;
  return NextResponse.json({ key, entries: await removeFromList(key, value) });
});
