import Link from "next/link";
import { Plus, UsersRound } from "lucide-react";
import prisma from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { formatMoney, fullName } from "@/lib/format";
import { formatSlot } from "@/lib/schedule";
import { Badge, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata = { title: "Group classes" };

const STATUS = { ACTIVE: ["Running", "green"], PAUSED: ["Paused", "amber"], ENDED: ["Closed", "slate"] } as const;

export default async function GroupsPage() {
  await requireRole("admin");
  const groups = await prisma.teachingGroup.findMany({
    include: {
      subject: true,
      level: true,
      teacher: { include: { user: true } },
      members: { where: { status: "ACTIVE" }, select: { id: true } },
      slots: { where: { active: true } },
    },
    orderBy: [{ status: "asc" }, { name: "asc" }],
  });
  return (
    <>
      <PageHeader
        eyebrow="Teaching"
        title="Group classes"
        description="One teacher teaching the same subject to several students at once. Each student pays the group rate per lesson; the teacher is paid a fixed rate per lesson."
        actions={
          <Link href="/admin/groups/new" className="btn-primary">
            <Plus className="h-4 w-4" /> New group
          </Link>
        }
      />
      {groups.length === 0 ? (
        <EmptyState icon={UsersRound} title="No group classes yet">
          Create one to teach several students the same subject at the same time.
        </EmptyState>
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="px-4 py-2.5">Group</th>
                <th className="px-3 py-2.5">Teacher</th>
                <th className="px-3 py-2.5">Weekly times</th>
                <th className="px-3 py-2.5 text-right">Students</th>
                <th className="px-3 py-2.5 text-right">Student pays</th>
                <th className="px-4 py-2.5 text-right">Teacher paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {groups.map((g) => (
                <tr key={g.id} className="align-top hover:bg-ivory/60">
                  <td className="px-4 py-3">
                    <Link href={`/admin/groups/${g.id}`} className="font-semibold text-navy-900 hover:underline">
                      {g.name}
                    </Link>
                    <p className="text-xs text-navy-500">
                      {g.subject.name}
                      {g.level ? ` · ${g.level.name}` : ""}
                    </p>
                    {g.status !== "ACTIVE" && (
                      <Badge tone={STATUS[g.status][1]} className="mt-1">
                        {STATUS[g.status][0]}
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-3 text-navy-700">{fullName(g.teacher.user)}</td>
                  <td className="px-3 py-3 text-navy-700">{g.slots.length ? g.slots.map((s) => <span key={s.id} className="block tabular-nums">{formatSlot(s)}</span>) : <span className="text-amber-700">None yet</span>}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{g.members.length}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatMoney(g.studentRate)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatMoney(g.teacherRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
