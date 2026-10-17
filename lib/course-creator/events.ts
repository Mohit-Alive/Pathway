/**
 * Progress events streamed (as newline-delimited JSON) while a chapter is
 * generated. Lives in its own module, without "server-only", so the browser
 * client can share the exact type the server emits.
 */
export type GenerationEvent =
  | { type: "chapter.start"; outlineId: string; title: string; isRegeneration: boolean }
  | { type: "content.ready"; outlineId: string; sections: number }
  | { type: "quiz.ready"; outlineId: string; questions: number }
  | { type: "chapter.complete"; outlineId: string }
  | { type: "course.complete" }
  | { type: "generation.error"; outlineId?: string; message: string };
