"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";
import { Loader2, Send, Undo2 } from "lucide-react";
import { releaseResults, sendBackToTeacher } from "@/lib/actions/exams";

export function ReleaseButton({ attemptIds, label }: { attemptIds: number[]; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn-primary"
      disabled={pending || !attemptIds.length}
      onClick={() =>
        confirm(`${label}? Students and parents will see the marks straight away.`) &&
        start(async () => {
          const r = await releaseResults(attemptIds);
          r.ok ? (toast.success(r.message), router.refresh()) : toast.error(r.error);
        })
      }
    >
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {label}
    </button>
  );
}

export function SendBack({ attemptId }: { attemptId: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  if (!open)
    return (
      <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
        <Undo2 className="h-4 w-4" /> Send back to the teacher
      </button>
    );
  return (
    <div className="w-full space-y-2 border border-amber-300 bg-amber-50/60 p-3">
      <label className="block">
        <span className="label">What should the teacher look at again?</span>
        <textarea className="input resize-y" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await sendBackToTeacher(attemptId, note);
              r.ok ? (toast.success(r.message), router.push("/admin/exams")) : toast.error(r.error);
            })
          }
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send back"}
        </button>
      </div>
    </div>
  );
}
