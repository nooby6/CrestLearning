import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { formatMoney } from "@/lib/format";
import type { Slice, YearReport } from "@/lib/finance-report";
import { Card } from "@/components/ui/primitives";
import { Legend, MoneyColumns } from "@/components/charts/Charts";
import { SERIES } from "@/components/charts/palette";

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const pctLabel = (p: number) => (p > 0 && p < 0.1 ? "<0.1%" : `${p >= 10 ? Math.round(p) : Math.round(p * 10) / 10}%`);

function Breakdown({ title, rows, total, color, empty }: { title: string; rows: Slice[]; total: number; color: string; empty: string }) {
  return (
    <section>
      <h3 className="mb-2 flex items-baseline justify-between gap-3 text-sm font-semibold text-navy-900">
        {title}
        <span className="tabular-nums">{formatMoney(total)}</span>
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-navy-400">{empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="sr-only">
            <tr>
              <th>Item</th>
              <th>Amount</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => {
              const p = pct(r.amount, total);
              return (
                <tr key={r.label}>
                  <td className="py-2 pr-3">
                    <span className="block text-navy-800">{r.label}</span>
                    <span className="mt-1 block h-1.5 bg-navy-50">
                      <span className="block h-1.5" style={{ width: `${Math.max(p, 1)}%`, background: color }} />
                    </span>
                  </td>
                  <td className="whitespace-nowrap py-2 pr-3 text-right align-top tabular-nums text-navy-900">{formatMoney(r.amount)}</td>
                  <td className="w-16 whitespace-nowrap py-2 text-right align-top font-semibold tabular-nums text-navy-900">{pctLabel(p)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** The office's view of money for a year: collected against spent each month, then where every shilling came from and went. */
export function YearFinance({ r, thisYear }: { r: YearReport; thisYear: number }) {
  const kept = r.collected - r.spent;
  const spentShare = pct(r.spent, r.collected);
  const any = r.collected > 0 || r.spent > 0;
  const nav = (
    <span className="flex items-center gap-1 text-sm">
      {r.year > r.firstYear ? (
        <Link href={`/admin?year=${r.year - 1}`} className="p-1 text-navy-500 hover:text-navy-900" aria-label={`${r.year - 1}`}>
          <ChevronLeft className="h-4 w-4" />
        </Link>
      ) : (
        <span className="w-6" />
      )}
      <span className="min-w-[3rem] text-center font-semibold tabular-nums text-navy-900">{r.year}</span>
      {r.year < thisYear ? (
        <Link href={`/admin?year=${r.year + 1}`} className="p-1 text-navy-500 hover:text-navy-900" aria-label={`${r.year + 1}`}>
          <ChevronRight className="h-4 w-4" />
        </Link>
      ) : (
        <span className="w-6" />
      )}
    </span>
  );

  return (
    <div className="mt-6 space-y-6" id="money">
      <Card title="Money in and out" description="Fees collected and money paid out, each month" action={nav}>
        <dl className="mb-5 grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="flex items-center gap-1.5 text-xs font-semibold text-navy-500">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[0] }} aria-hidden /> Collected
            </dt>
            <dd className="mt-1 font-display text-2xl font-extrabold tabular-nums text-navy-900">{formatMoney(r.collected)}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1.5 text-xs font-semibold text-navy-500">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[1] }} aria-hidden /> Spent
            </dt>
            <dd className="mt-1 font-display text-2xl font-extrabold tabular-nums text-navy-900">{formatMoney(r.spent)}</dd>
            {r.collected > 0 && <p className="text-xs text-navy-500">{pctLabel(spentShare)} of what was collected</p>}
          </div>
          <div>
            <dt className="text-xs font-semibold text-navy-500">Kept</dt>
            <dd className={`mt-1 font-display text-2xl font-extrabold tabular-nums ${kept < 0 ? "text-rose-700" : "text-navy-900"}`}>{formatMoney(kept)}</dd>
            {r.collected > 0 && <p className="text-xs text-navy-500">{pctLabel(pct(kept, r.collected))} of what was collected</p>}
          </div>
        </dl>
        {any ? (
          <>
            <div className="mb-2 flex justify-end">
              <Legend items={[{ label: "Collected", color: SERIES[0] }, { label: "Spent", color: SERIES[1] }]} />
            </div>
            <MoneyColumns data={r.months.map((m) => ({ label: m.label, values: [m.collected, m.spent] }))} series={["Collected", "Spent"]} />
          </>
        ) : (
          <p className="py-10 text-center text-sm text-navy-400">No payments or spending recorded in {r.year}.</p>
        )}
      </Card>

      <Card
        title={`Every shilling in ${r.year}`}
        description="Collected: fee payments received, shared across what each invoice was for. Spent: teacher pay and money taken out of the school wallet."
      >
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="space-y-6">
            <Breakdown title="Where it came from" rows={r.income} total={r.collected} color={SERIES[0]} empty="No fees collected this year." />
            <Breakdown title="How it was paid" rows={r.methods} total={r.collected} color={SERIES[0]} empty="No payments this year." />
          </div>
          <div className="space-y-6">
            <Breakdown title="Where it went" rows={r.spending} total={r.spent} color={SERIES[1]} empty="Nothing paid out this year." />
            {r.collected > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-navy-900">Of every Ksh 100 collected</h3>
                <div className="flex h-3 overflow-hidden bg-navy-50" role="img" aria-label={`${pctLabel(Math.min(100, spentShare))} spent, ${pctLabel(Math.max(0, 100 - spentShare))} kept`}>
                  <span style={{ width: `${Math.min(100, spentShare)}%`, background: SERIES[1] }} />
                  <span style={{ width: `${Math.max(0, 100 - spentShare)}%`, background: SERIES[0] }} />
                </div>
                <p className="mt-2 text-sm text-navy-700">
                  Ksh {Math.round(Math.min(100, spentShare))} went out, Ksh {Math.max(0, 100 - Math.round(Math.min(100, spentShare)))} was kept
                  {r.spending.length > 0 && (
                    <>
                      {" "}
                      · teacher pay alone took Ksh{" "}
                      {Math.round(pct(r.spending.filter((s) => s.label.startsWith("Teacher pay")).reduce((a, s) => a + s.amount, 0), r.collected))}
                    </>
                  )}
                  .
                </p>
              </section>
            )}
          </div>
        </div>

        <div className="mt-8 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="table-head">
                <th className="px-3 py-2">Month</th>
                <th className="px-3 py-2 text-right">Collected</th>
                <th className="px-3 py-2 text-right">Spent</th>
                <th className="px-3 py-2 text-right">Kept</th>
                <th className="px-3 py-2 text-right">Spent of collected</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {r.months.map((m) => (
                <tr key={m.key} className={m.collected || m.spent ? "" : "text-navy-300"}>
                  <td className="px-3 py-2">{m.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.collected ? formatMoney(m.collected) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.spent ? formatMoney(m.spent) : "—"}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${m.collected - m.spent < 0 ? "text-rose-700" : ""}`}>{m.collected || m.spent ? formatMoney(m.collected - m.spent) : "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{m.collected ? pctLabel(pct(m.spent, m.collected)) : m.spent ? "—" : ""}</td>
                </tr>
              ))}
              <tr className="font-semibold text-navy-900">
                <td className="px-3 py-2">{r.year}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.collected)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatMoney(r.spent)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${kept < 0 ? "text-rose-700" : ""}`}>{formatMoney(kept)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.collected ? pctLabel(spentShare) : "—"}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
