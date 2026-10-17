"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, WandSparkles } from "lucide-react";
import type { CourseDifficulty } from "@/lib/db/schema";
import { createOutline } from "./api";

const LEVELS: { value: CourseDifficulty; label: string; hint: string }[] = [
  { value: "beginner", label: "Beginner", hint: "No prior knowledge" },
  { value: "intermediate", label: "Intermediate", hint: "Know the basics" },
  { value: "advanced", label: "Advanced", hint: "Go deep" },
];

export function CreateCourseForm() {
  const router = useRouter();
  const [topic, setTopic] = useState("");
  const [difficulty, setDifficulty] = useState<CourseDifficulty>("beginner");
  const [pending, setPending] = useState(false);

  const canSubmit = topic.trim().length >= 3 && !pending;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setPending(true);
    try {
      const { courseId } = await createOutline(topic.trim(), difficulty);
      router.push(`/course-creator/${courseId}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create the course.");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="mb-1 flex items-center gap-2 text-blue-600">
        <WandSparkles className="h-5 w-5" />
        <h2 className="text-lg font-extrabold tracking-tight text-slate-900">Create a course on anything</h2>
      </div>
      <p className="mb-6 text-sm font-medium text-slate-500">
        Describe what you want to learn. You will review and edit the chapter outline before anything is written.
      </p>

      <label htmlFor="topic" className="mb-2 block text-xs font-extrabold uppercase tracking-wider text-slate-500">
        Topic
      </label>
      <input
        id="topic"
        value={topic}
        onChange={(e) => setTopic(e.target.value)}
        maxLength={200}
        disabled={pending}
        placeholder="e.g. Docker for backend developers"
        className="w-full rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-medium text-slate-900 transition-all placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
      />

      <fieldset className="mt-5" disabled={pending}>
        <legend className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-500">Your level</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {LEVELS.map((level) => (
            <label
              key={level.value}
              className={`cursor-pointer rounded-lg border px-4 py-3 transition-colors ${
                difficulty === level.value
                  ? "border-blue-500 bg-blue-50 ring-1 ring-blue-500"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <input
                type="radio"
                name="difficulty"
                value={level.value}
                checked={difficulty === level.value}
                onChange={() => setDifficulty(level.value)}
                className="sr-only"
              />
              <span className="block text-sm font-bold text-slate-900">{level.label}</span>
              <span className="block text-xs font-medium text-slate-500">{level.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <button
        type="submit"
        disabled={!canSubmit}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" /> Designing your outline… (about 15 seconds)
          </>
        ) : (
          "Generate outline"
        )}
      </button>
    </form>
  );
}
