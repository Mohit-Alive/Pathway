import type { Difficulty } from "./schema";

/**
 * Prompts for the three agents. Ported from Zobique's Course Creator and kept
 * as TS constants (not .txt files) so they are bundled with the function on
 * serverless platforms instead of being read from disk at runtime.
 */
export const PROMPT_VERSION = "v1";

export const DIFFICULTY_GUIDANCE: Record<Difficulty, string> = {
  beginner:
    "Assume no prior knowledge. Define every term, use everyday analogies, keep examples small and runnable, and avoid jargon unless it is explained.",
  intermediate:
    "Assume working familiarity with the basics. Focus on practical application, real-world workflows, trade-offs and common mistakes.",
  advanced:
    "Assume solid experience. Go deep into internals, performance, edge cases, design trade-offs and production concerns. Skip beginner explanations.",
};

export function buildOutlinePrompt(args: { topic: string; difficulty: Difficulty }): string {
  return `You are an expert curriculum designer building a self-paced course.

Topic: ${args.topic}
Learner level: ${args.difficulty}
Level guidance: ${DIFFICULTY_GUIDANCE[args.difficulty]}

Design a course of 5 to 7 chapters that takes the learner from where they are to real competence in this topic.

Rules:
- Chapter titles must be specific to the topic (for example "Writing your first Dockerfile", never generic titles like "Introduction", "Core Concepts", "Best Practices" or "Next Steps").
- Order chapters so each builds on the previous one; the last chapter should be a practical capstone or real-world application.
- Each description is one or two sentences stating concretely what the learner will understand or be able to do.
- estimated_minutes is realistic reading-plus-practice time per chapter, between 15 and 45.
- course_title is a short, compelling title (max 80 characters) that is not just the topic repeated.
- If the topic is unclear, interpret it sensibly as a learning goal.

Return a JSON object exactly in this shape:
{
  "course_title": "string",
  "subtopics": [
    {"title": "string", "description": "string", "estimated_minutes": 25}
  ]
}`;
}

export function buildContentPrompt(payload: unknown): string {
  return `You are an expert teacher writing one chapter of a self-paced course. A learner should be able to master this chapter from your notes alone.

Course context (JSON):
${JSON.stringify(payload)}

Write the chapter "current_chapter". Follow "difficulty_guidance". Build on "previous_chapter_summaries" without repeating them, and do not cover material that belongs to later chapters in "course_outline".

Content requirements:
- 7 to 10 sections, in a natural teaching flow: why it matters, core ideas, how it works step by step, a fully worked concrete example, common mistakes, and a short recap.
- Be specific and concrete to this topic: real commands, real code, real numbers, real tool names. No filler and no generic study advice.
- Use markdown inside text sections: short paragraphs, bullet lists, **bold** key terms, tables where useful, and fenced code blocks with a language tag (\`\`\`python, \`\`\`bash, ...) whenever code or commands help.
- Each text section has a short "title" (3-7 words) and 80-200 words of markdown. Do not start markdown with a heading; the title is rendered separately.
- Include 2 or 3 callout sections (style "insight", "tip" or "warning") of 1-3 sentences each.
- Include exactly 1 mermaid section only if a diagram genuinely clarifies a process or structure. Mermaid rules: start with "flowchart TD" or "flowchart LR" or "sequenceDiagram"; one statement per line; node ids are simple letters/words; ALL node labels in double quotes, e.g. A["Build image"] --> B["Run container"]; no parentheses, semicolons or HTML outside quotes.
- summary: one sentence (max 30 words) capturing the key takeaway.
- estimated_read_minutes: realistic reading time for the chapter.

Return a JSON object exactly in this shape:
{
  "estimated_read_minutes": 12,
  "summary": "string",
  "sections": [
    {"type": "text", "title": "string", "markdown": "string"},
    {"type": "callout", "style": "insight", "title": "string", "markdown": "string"},
    {"type": "mermaid", "title": "string", "code": "flowchart TD\\n  A[\\"Step one\\"] --> B[\\"Step two\\"]"}
  ]
}`;
}

export function buildQuizPrompt(payload: unknown): string {
  return `You are writing a checkpoint quiz for one chapter of a course.

Chapter (JSON):
${JSON.stringify(payload)}

Write 4 multiple-choice questions that test understanding of THIS chapter's content (not trivia, not wording recall).

Rules:
- Every question must be answerable from "chapter_content".
- Mix question types: concept understanding, applying the idea to a short scenario, spotting a mistake, choosing the right tool or step.
- Exactly 4 options per question, all plausible and similar in length; exactly one is correct.
- No "all of the above", "none of the above", or joke options.
- correct_answer must be copied exactly from options.
- explanation: 1-2 sentences on why the answer is right (and why the tempting wrong option is wrong). Options are shuffled before display, so never refer to options by letter or position ("A", "the first option"); quote or paraphrase them instead.
- Options must not contain letter prefixes like "A)" or "1.".
- Match the "difficulty" level.

Return a JSON object exactly in this shape:
{
  "questions": [
    {"question": "string", "options": ["string", "string", "string", "string"], "correct_answer": "string", "explanation": "string"}
  ]
}`;
}
