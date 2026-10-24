"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CircleCheck, Loader2, XCircle } from "lucide-react";
import { QUIZ_PASS_MARK } from "@/lib/course-creator/schema";
import type { ChapterView, PublicQuizQuestion, QuizSubmissionResult } from "@/lib/dal/course-creator";
import { submitQuiz } from "./api";

type Quiz = NonNullable<ChapterView["quiz"]>;

export interface QuizReviewData {
  questions: PublicQuizQuestion[];
  result: QuizSubmissionResult;
}

interface QuizPanelProps {
  courseId: string;
  chapterId: string;
  quiz: Quiz;
  disabled?: boolean;
  /** Called once with the questions and result when the learner passes. */
  onPassed: (review: QuizReviewData) => void;
}

/** The checkpoint quiz. Passing (>= 60%) completes the chapter and unlocks the next one. */
export function QuizPanel({ courseId, chapterId, quiz, disabled, onPassed }: QuizPanelProps) {
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState<QuizSubmissionResult | null>(null);

  const allAnswered = quiz.questions.every((q) => answers[q.index] !== undefined);

  async function onSubmit() {
    setSubmitting(true);
    try {
      const { result } = await submitQuiz(
        courseId,
        chapterId,
        quiz.questions.map((q) => ({ questionIndex: q.index, selected: answers[q.index] }))
      );
      if (result.passed) onPassed({ questions: quiz.questions, result });
      else setFailed(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not submit the quiz.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-labelledby="quiz-heading" className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 bg-slate-50/50 p-5">
        <h3 id="quiz-heading" className="text-lg font-extrabold tracking-tight text-slate-900">
          Chapter checkpoint
        </h3>
        <p className="text-sm font-medium text-slate-500">
          Score at least {QUIZ_PASS_MARK}% to complete this chapter and unlock the next one.
          {quiz.attempts > 0 && ` Attempts so far: ${quiz.attempts}.`}
        </p>
      </div>

      <div className="space-y-6 p-5">
        {quiz.questions.map((question, position) => {
          const wrong = failed ? !failed.results[position]?.isCorrect : false;
          return (
            <fieldset
              key={question.index}
              disabled={submitting || disabled}
              className={`rounded-xl border p-4 ${wrong ? "border-red-200 bg-red-50/40" : "border-slate-200"}`}
            >
              <legend className="px-1 text-sm font-bold text-slate-900">
                {position + 1}. {question.question}
              </legend>
              <div className="mt-2 space-y-2">
                {question.options.map((option) => (
                  <label
                    key={option}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${
                      answers[question.index] === option
                        ? "border-blue-500 bg-blue-50 text-slate-900"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`q-${question.index}`}
                      checked={answers[question.index] === option}
                      onChange={() => {
                        setFailed(null);
                        setAnswers((prev) => ({ ...prev, [question.index]: option }));
                      }}
                      className="mt-0.5 accent-blue-600"
                    />
                    <span>{option}</span>
                  </label>
                ))}
              </div>
              {wrong && <p className="mt-2 text-xs font-bold text-red-600">Not quite. Rethink this one.</p>}
            </fieldset>
          );
        })}

        {failed && (
          <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-800">
            You scored {failed.score}% ({failed.correctCount}/{failed.totalQuestions}). You need {QUIZ_PASS_MARK}% to
            continue. Re-read the chapter, fix the marked questions and submit again.
          </p>
        )}

        <button
          type="button"
          onClick={onSubmit}
          disabled={!allAnswered || submitting || disabled}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-6 py-3.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : "Submit answers"}
        </button>
      </div>
    </section>
  );
}

/** Read-only review shown after passing: the learner's picks, the right answers and why. */
export function QuizReview({ review }: { review: QuizReviewData }) {
  const { questions, result } = review;
  return (
    <section aria-labelledby="review-heading" className="rounded-2xl border border-emerald-200 bg-white shadow-sm">
      <div className="border-b border-emerald-100 bg-emerald-50/60 p-5">
        <h3 id="review-heading" className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-emerald-800">
          <CircleCheck className="h-5 w-5" /> Chapter complete: {result.score}%
        </h3>
        <p className="text-sm font-medium text-emerald-700">
          {result.correctCount} of {result.totalQuestions} correct. Here is why each answer is right.
        </p>
      </div>
      <ol className="space-y-5 p-5">
        {questions.map((question, position) => {
          const outcome = result.results[position];
          return (
            <li key={question.index} className="text-sm">
              <p className="mb-2 font-bold text-slate-900">
                {position + 1}. {question.question}
              </p>
              <ul className="space-y-1.5">
                {question.options.map((option) => {
                  const isCorrect = option === outcome.correctAnswer;
                  const isPicked = option === outcome.selected;
                  return (
                    <li
                      key={option}
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 font-medium ${
                        isCorrect
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : isPicked
                            ? "border-red-200 bg-red-50 text-red-800"
                            : "border-slate-100 text-slate-500"
                      }`}
                    >
                      {isCorrect ? (
                        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : isPicked ? (
                        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                      ) : (
                        <span className="w-4 shrink-0" />
                      )}
                      <span>{option}</span>
                    </li>
                  );
                })}
              </ul>
              {outcome.explanation && <p className="mt-2 font-medium text-slate-600">{outcome.explanation}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
