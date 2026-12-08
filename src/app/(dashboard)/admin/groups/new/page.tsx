import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui/primitives";
import { GroupForm } from "../GroupControls";
import { groupFormData } from "../data";

export const metadata = { title: "New group class" };

export default async function NewGroupPage() {
  await requireRole("admin");
  const data = await groupFormData();
  return (
    <>
      <Link href="/admin/groups" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Group classes
      </Link>
      <PageHeader eyebrow="Group classes" title="New group class" description="One teacher, one subject, several students. Add the students and weekly times on the next page." />
      <div className="max-w-3xl">
        <Card>
          <GroupForm {...data} />
        </Card>
      </div>
    </>
  );
}
