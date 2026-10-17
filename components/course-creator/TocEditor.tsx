"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, ChevronUp, Loader2, Plus, Trash2 } from "lucide-react";
import { MAX_CHAPTERS } from "@/lib/course-creator/schema";
import { saveToc } from "./api";

interface Item {
  key: number;
  title: string;
  description: string;
  estimatedMinutes: number;
}

interface TocEditorProps {
  courseId: string;
  initialTitle: string;
  initialChapters: { title: string; description: string; estimatedMinutes: number }[];
  /** When provided, a "Start generating" button saves the outline and then calls this. */
  onStart?: () => void;
  disabled?: boolean;
}

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-900 transition-all placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60";

export function TocEditor({ courseId, initialTitle, initialChapters, onStart, disabled }: TocEditorProps) {
  const router = useRouter();
  const nextKey = useRef(initialChapters.length);
  const [title, setTitle] = useState(initialTitle);
  const [items, setItems] = useState<Item[]>(initialChapters.map((c, key) => ({ key, ...c })));
  const [saving, setSaving] = useState(false);

  const valid =
    title.trim().length >= 3 &&
    items.length >= 1 &&
    items.every(
      (i) =>
        i.title.trim().length >= 3 &&
        i.description.trim().length >= 5 &&
        Number.isInteger(i.estimatedMinutes) &&
        i.estimatedMinutes >= 1 &&
        i.estimatedMinutes <= 180
    );
  const busy = saving || disabled;
  const totalMinutes = items.reduce((sum, i) => sum + (i.estimatedMinutes || 0), 0);

  const update = (key: number, patch: Partial<Item>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  const move = (index: number, delta: -1 | 1) =>
    setItems((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  async function save(): Promise<boolean> {
    setSaving(true);
    try {
      await saveToc(courseId, {
        courseTitle: title.trim(),
        subtopics: items.map((i) => ({
          title: i.title.trim(),
          description: i.description.trim(),
          estimatedMinutes: i.estimatedMinutes,
        })),
      });
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the outline.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 bg-slate-50/50 p-6">
        <label htmlFor="course-title" className="mb-2 block text-xs font-extrabold uppercase tracking-wider text-slate-500">
          Course title
        </label>
        <input
          id="course-title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={150}
          disabled={busy}
          className={`${inputClass} text-base font-bold`}
        />
        <p className="mt-2 text-xs font-medium text-slate-500">
          Rename, reorder, add or remove chapters. Each chapter is written one at a time after you start.
        </p>
      </div>

      <ol className="divide-y divide-slate-100">
        {items.map((item, index) => (
          <li key={item.key} className="flex gap-3 p-4 sm:p-5">
            <div className="flex shrink-0 flex-col items-center gap-1">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-500">
                {index + 1}
              </span>
              <button
                type="button"
                aria-label={`Move chapter ${index + 1} up`}
                disabled={busy || index === 0}
                onClick={() => move(index, -1)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={`Move chapter ${index + 1} down`}
                disabled={busy || index === items.length - 1}
                onClick={() => move(index, 1)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <input
                aria-label={`Chapter ${index + 1} title`}
                value={item.title}
                onChange={(e) => update(item.key, { title: e.target.value })}
                maxLength={255}
                disabled={busy}
                className={`${inputClass} font-bold`}
              />
              <textarea
                aria-label={`Chapter ${index + 1} description`}
                value={item.description}
                onChange={(e) => update(item.key, { description: e.target.value })}
                maxLength={500}
                rows={2}
                disabled={busy}
                className={`${inputClass} resize-none`}
              />
              <label className="flex items-center gap-2 text-xs font-bold text-slate-500">
                <input
                  type="number"
                  min={1}
                  max={180}
                  value={item.estimatedMinutes || ""}
                  onChange={(e) => update(item.key, { estimatedMinutes: Math.trunc(Number(e.target.value)) || 0 })}
                  disabled={busy}
                  className={`${inputClass} w-20`}
                />
                minutes
              </label>
            </div>

            <button
              type="button"
              aria-label={`Remove chapter ${index + 1}`}
              disabled={busy || items.length <= 1}
              onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}
              className="h-fit rounded-lg p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/50 p-4 sm:p-5">
        <button
          type="button"
          disabled={busy || items.length >= MAX_CHAPTERS}
          onClick={() =>
            setItems((prev) => [
              ...prev,
              { key: nextKey.current++, title: "", description: "", estimatedMinutes: 25 },
            ])
          }
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <Plus className="h-4 w-4" /> Add chapter
        </button>

        <div className="flex items-center gap-3">
          <span className="text-xs font-bold text-slate-400">
            {items.length} chapters · ~{totalMinutes} min
          </span>
          <button
            type="button"
            disabled={busy || !valid}
            onClick={async () => {
              if (await save()) {
                toast.success("Outline saved");
                router.refresh();
              }
            }}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save changes"}
          </button>
          {onStart && (
            <button
              type="button"
              disabled={busy || !valid}
              onClick={async () => {
                if (await save()) onStart();
              }}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:opacity-40"
            >
              Start generating
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
