import { FileText } from "lucide-react";

/** The pages a student uploaded: photos shown inline, PDFs as links. Opened through /files, which checks access. */
export function ScriptFiles({ files }: { files: { id: string; name: string; mimeType: string }[] }) {
  if (!files.length) return <p className="text-sm text-navy-400">No pages uploaded.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {files.map((f, i) => (
        <li key={f.id} className="border border-line bg-white">
          <a href={`/files/${f.id}`} target="_blank" rel="noreferrer" className="block hover:bg-ivory">
            {f.mimeType.startsWith("image/") ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/files/${f.id}`} alt={`Page ${i + 1} of the script`} className="max-h-72 w-full object-contain" loading="lazy" />
            ) : (
              <span className="flex items-center gap-2 px-3 py-6 text-sm font-medium text-navy-800">
                <FileText className="h-5 w-5 text-gold-600" /> {f.name}
              </span>
            )}
            <span className="block border-t border-line px-3 py-1.5 text-xs text-navy-500">
              {i + 1}. {f.name} · open full size
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
