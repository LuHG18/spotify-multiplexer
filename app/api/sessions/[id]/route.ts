import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { deleteSession, getSession, renameSession } from "@/lib/db";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const { id } = await params;
    const { name } = await req.json();
    if (!name || typeof name !== "string") {
      return NextResponse.json({ error: "invalid_name" }, { status: 400 });
    }
    if (!(await getSession(id))) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    await renameSession(id, name.trim());
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const { id } = await params;
    await deleteSession(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
