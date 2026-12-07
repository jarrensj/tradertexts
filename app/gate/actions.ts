"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  GATE_COOKIE,
  GATE_COOKIE_MAX_AGE,
  safeReturnPath,
  unlock,
} from "@/lib/gate";

/** The gate form's action: the right password sets the gate cookie. */
export async function enterPassword(formData: FormData) {
  const from = safeReturnPath(String(formData.get("from") ?? ""));
  const token = unlock(String(formData.get("password") ?? ""));

  if (!token) {
    const params = new URLSearchParams({ error: "1" });
    if (from !== "/") params.set("from", from);
    redirect(`/gate?${params}`);
  }

  (await cookies()).set(GATE_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: GATE_COOKIE_MAX_AGE,
    path: "/",
  });
  redirect(from);
}
