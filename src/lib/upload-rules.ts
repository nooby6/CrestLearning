import "server-only";
import type { CurrentUser } from "./auth";
import { hasAdminAccess } from "./roles";
import { ALLOWED_TYPES } from "./work";

export const PURPOSES = ["resource", "submission", "avatar", "exam", "script"] as const;
export type Purpose = (typeof PURPOSES)[number];
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Exam papers, mark schemes and answer scripts: PDFs and photos. */
export const SCRIPT_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

/** Who may upload what. "exam": question papers and mark schemes (staff); "script": a student's written answers. */
export function mayUpload(me: CurrentUser, purpose: Purpose): boolean {
  if (purpose === "resource" || purpose === "exam") return hasAdminAccess(me) || me.role === "TEACHER";
  if (purpose === "submission" || purpose === "script") return me.role === "STUDENT";
  return hasAdminAccess(me) || me.role === "TEACHER";
}

export const allowedTypesFor = (purpose: Purpose) =>
  purpose === "avatar" ? IMAGE_TYPES : purpose === "exam" || purpose === "script" ? SCRIPT_TYPES : Object.keys(ALLOWED_TYPES);

/** Blob pathnames are namespaced per purpose and uploader, so a token can only write into the uploader's own folder. */
export const blobPrefix = (purpose: Purpose, userId: string) => `${purpose}/${userId}/`;
