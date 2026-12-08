import "server-only";
import prisma from "./prisma";
import { deleteStoredFile } from "./storage";

/** Deletes uploads older than a day that nothing uses (abandoned forms, replaced photos and files). */
export async function removeOrphanFiles(): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const avatars = await prisma.user.findMany({ where: { avatarUrl: { startsWith: "/files/" } }, select: { avatarUrl: true } });
  const avatarIds = avatars.map((u) => u.avatarUrl!.slice("/files/".length));
  const orphans = await prisma.storedFile.findMany({
    where: {
      createdAt: { lt: cutoff },
      resources: { none: {} },
      submissionFiles: { none: {} },
      examPapers: { none: {} },
      examSchemes: { none: {} },
      attemptFiles: { none: {} },
      id: { notIn: avatarIds },
    },
    select: { id: true },
    take: 500,
  });
  for (const f of orphans) await deleteStoredFile(f.id);
  return orphans.length;
}
