import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireRole } from "@/lib/auth";
import { setupOptions } from "@/lib/exam-queries";
import { Card, PageHeader } from "@/components/ui/primitives";
import { SetupForm } from "@/components/exams/SetupForm";

export const metadata = { title: "New exam or CAT" };

export default async function NewExamPage() {
  const me = await requireRole("teacher");
  const options = await setupOptions(me.id);
  return (
    <>
      <Link href="/teacher/exams" className="mb-4 inline-flex items-center gap-1 text-sm text-navy-400 hover:text-navy-700">
        <ChevronLeft className="h-4 w-4" /> Exams & CATs
      </Link>
      <PageHeader eyebrow="Exams & CATs" title="New exam or CAT" description="Start with the details. You add the questions, or upload a past paper, on the next page." />
      <div className="max-w-4xl">
        <Card>
          <SetupForm subjects={options.subjects} levels={options.levels} />
        </Card>
      </div>
    </>
  );
}
