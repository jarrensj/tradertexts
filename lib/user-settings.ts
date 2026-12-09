import "server-only";

import { getDb } from "./supabase";

// Per-person settings, one row per handle in user_settings. Someone without
// a row has the defaults. Texts set them today; a web settings page can read
// and write the same row through these functions.

/** How watchlists show a price change: "+2.3%", "+$2,050.12", or both. */
export type ChangeFormat = "percent" | "dollars" | "both";

/** The format for someone who hasn't picked one. */
export const DEFAULT_CHANGE_FORMAT: ChangeFormat = "percent";

/** The change format a person picked, or the default. */
export async function getChangeFormat(handle: string): Promise<ChangeFormat> {
  const { data, error } = await getDb()
    .from("user_settings")
    .select("change_format")
    .eq("handle", handle)
    .maybeSingle();
  if (error) throw new Error(`Loading settings failed: ${error.message}`);
  return (data as { change_format: ChangeFormat } | null)?.change_format ?? DEFAULT_CHANGE_FORMAT;
}

/** Saves the change format a person picked. */
export async function setChangeFormat(handle: string, format: ChangeFormat): Promise<void> {
  const { error } = await getDb()
    .from("user_settings")
    .upsert(
      { handle, change_format: format, updated_at: new Date().toISOString() },
      { onConflict: "handle" },
    );
  if (error) throw new Error(`Saving settings failed: ${error.message}`);
}
