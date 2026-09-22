import { describe, expect, it } from "vitest";
import {
  clip,
  contentAsText,
  extractJson,
  isContentDetailedEnough,
  isSafeMermaid,
  normalizeOutline,
  normalizeQuiz,
  parseContent,
  resolveOptionReferences,
  shuffle,
} from "../../lib/course-creator/normalize";

const current = { id: "st_2", title: "Writing your first Dockerfile", estimatedMinutes: 25 };

describe("extractJson", () => {
  it("parses plain JSON", () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
  });
  it("parses JSON inside a code fence", () => {
    expect(extractJson('Here you go:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
  });
  it("finds a JSON object surrounded by prose", () => {
    expect(extractJson('Sure! {"a":3} hope that helps')).toEqual({ a: 3 });
  });
  it("strips <think> blocks from reasoning models", () => {
    expect(extractJson('<think>{"a":0}</think>{"a":4}')).toEqual({ a: 4 });
  });
  it("returns null for garbage and empty input", () => {
    expect(extractJson("not json")).toBeNull();
    expect(extractJson("")).toBeNull();
  });
});

describe("clip", () => {
  it("collapses whitespace and cuts on a word boundary with an ellipsis", () => {
    expect(clip("  hello   world  ", 50)).toBe("hello world");
    expect(clip("alpha beta gamma delta", 12)).toBe("alpha beta…");
  });
});

describe("normalizeOutline", () => {
  const item = (title: string) => ({ title, description: "Learn it well enough to use it.", estimated_minutes: 20 });

  it("assigns sequential server-side ids and sums minutes", () => {
    const out = normalizeOutline(
      { course_title: "Docker, properly", subtopics: [item("Images and layers"), item("Writing a Dockerfile"), item("Compose basics")] },
      "docker"
    );
    expect(out.subtopics.map((s) => s.id)).toEqual(["st_1", "st_2", "st_3"]);
    expect(out.estimatedTotalMinutes).toBe(60);
    expect(out.courseTitle).toBe("Docker, properly");
  });

  it("accepts alias keys and clamps minutes into 10-60", () => {
    const out = normalizeOutline(
      {
        title: "Aliases",
        chapters: [
          { name: "One chapter", summary: "A fine summary here", estimated_minutes: "500 minutes" },
          { name: "Two chapter", summary: "A fine summary here", estimated_minutes: 1 },
          { name: "Three chapter", summary: "A fine summary here" },
        ],
      },
      "topic"
    );
    expect(out.subtopics.map((s) => s.estimatedMinutes)).toEqual([60, 10, 25]);
  });

  it("caps at 10 chapters and rejects outlines with fewer than 3", () => {
    const many = Array.from({ length: 14 }, (_, i) => item(`Chapter number ${i + 1}`));
    expect(normalizeOutline({ subtopics: many }, "t").subtopics).toHaveLength(10);
    expect(() => normalizeOutline({ subtopics: [item("Only one"), item("Only two")] }, "t")).toThrow(/usable chapters/);
  });

  it("falls back to the topic when the title is missing", () => {
    const out = normalizeOutline({ subtopics: [item("Aaa"), item("Bbb"), item("Ccc")] }, "Rust ownership");
    expect(out.courseTitle).toBe("Rust ownership");
  });
});

describe("parseContent", () => {
  const longText = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");

  it("normalizes aliases, overrides model-supplied ids and falls back on a short summary", () => {
    const content = parseContent(
      {
        subtopic_id: "evil",
        summary: "short",
        sections: [
          { type: "diagram", code: '```mermaid\nflowchart TD\n  A["a"] --> B["b"]\n```' },
          { heading: "Why", content: "Because." },
          { style: "tip", body: "A tip." },
          { type: "text", markdown: "" }, // dropped: empty
        ],
      },
      current
    );
    expect(content.subtopicId).toBe("st_2");
    expect(content.sections.map((s) => s.type)).toEqual(["mermaid", "text", "callout"]);
    expect(content.summary).toContain("Writing your first Dockerfile");
    const mermaid = content.sections[0];
    expect(mermaid.type === "mermaid" && mermaid.code.startsWith("flowchart TD")).toBe(true);
  });

  it("drops unsafe mermaid sections instead of failing the chapter", () => {
    const content = parseContent(
      {
        summary: "A perfectly good one sentence summary.",
        sections: [
          { type: "mermaid", code: 'flowchart TD\n  A["x"] --> B["y"]\n  click A callback' },
          { type: "text", markdown: "kept" },
        ],
      },
      current
    );
    expect(content.sections.map((s) => s.type)).toEqual(["text"]);
  });

  it("throws when nothing usable remains", () => {
    expect(() => parseContent({ sections: [] }, current)).toThrow();
    expect(() => parseContent("nope", current)).toThrow();
  });

  it("judges depth by section count and word count", () => {
    const shallow = parseContent({ sections: [{ type: "text", markdown: "tiny" }] }, current);
    expect(isContentDetailedEnough(shallow)).toBe(false);
    const deep = parseContent(
      { sections: Array.from({ length: 6 }, () => ({ type: "text", markdown: longText })) },
      current
    );
    expect(isContentDetailedEnough(deep)).toBe(true);
  });

  it("contentAsText skips diagrams and includes titles", () => {
    const content = parseContent(
      {
        sections: [
          { type: "text", title: "Title A", markdown: "Body A" },
          { type: "mermaid", code: "flowchart TD\n  A --> B" },
        ],
      },
      current
    );
    expect(contentAsText(content)).toBe("Title A\n\nBody A");
  });
});

describe("isSafeMermaid", () => {
  it("accepts known diagram types", () => {
    expect(isSafeMermaid('flowchart LR\n  A["a"] --> B["b"]')).toBe(true);
    expect(isSafeMermaid("sequenceDiagram\n  A->>B: hi")).toBe(true);
  });
  it.each([
    ["unknown type", "notadiagram\n  A --> B"],
    ["html", 'flowchart TD\n  A["<script>alert(1)</script>"] --> B'],
    ["click directive", "flowchart TD\n  A --> B\n  click A call()"],
    ["init directive", '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n A-->B'],
    ["too short", "flow"],
  ])("rejects %s", (_name, code) => {
    expect(isSafeMermaid(code)).toBe(false);
  });
});

describe("resolveOptionReferences", () => {
  const options = ["Use a volume", "Copy the files", "Bake it in", "Mount a socket"];

  it("replaces ordinal and letter references with the option text", () => {
    expect(resolveOptionReferences("The first option is wrong.", options)).toBe("“Use a volume” is wrong.");
    expect(resolveOptionReferences("Option C wins because it is cached.", options)).toBe(
      "“Bake it in” wins because it is cached."
    );
    expect(resolveOptionReferences("Choice (2) fails.", options)).toBe("“Copy the files” fails.");
  });

  it("leaves ordinary prose alone", () => {
    const prose = "You can answer a question with a command; the last option you tried is irrelevant.";
    expect(resolveOptionReferences("Pick an answer a user would expect.", options)).toBe(
      "Pick an answer a user would expect."
    );
    expect(resolveOptionReferences(prose, options)).toContain("answer a question");
  });
});

describe("normalizeQuiz", () => {
  const q = (over: Record<string, unknown> = {}) => ({
    question: "What does COPY do in a Dockerfile?",
    options: ["Copies files into the image", "Starts a container", "Pulls an image", "Deletes a layer"],
    correct_answer: "Copies files into the image",
    explanation: "COPY adds files from the build context into the image.",
    ...over,
  });
  const noShuffle = () => 0.999999; // Fisher-Yates with rng≈1 leaves the order unchanged

  it("keeps the correct answer text after shuffling", () => {
    const [out] = normalizeQuiz({ questions: [q()] });
    expect(out.options).toHaveLength(4);
    expect(out.options).toContain(out.correctAnswer);
    expect(out.correctAnswer).toBe("Copies files into the image");
  });

  it("resolves letter, index and prefixed answers", () => {
    const outs = normalizeQuiz(
      {
        questions: [
          q({ question: "Question one here?", correct_answer: "B" }),
          q({ question: "Question two here?", correct_answer: 2 }),
          q({
            question: "Question three here?",
            options: ["A) Copies files into the image", "B) Starts a container", "C) Pulls an image", "D) Deletes a layer"],
            correct_answer: "A) Copies files into the image",
          }),
        ],
      },
      noShuffle
    );
    expect(outs.map((o) => o.correctAnswer)).toEqual([
      "Starts a container",
      "Pulls an image",
      "Copies files into the image",
    ]);
    expect(outs[2].options[0]).toBe("Copies files into the image"); // prefix stripped
  });

  it("drops invalid, duplicate and wrong-arity questions", () => {
    const outs = normalizeQuiz([
      q(),
      q(), // duplicate question text
      q({ question: "Only three options?", options: ["a", "b", "c"] }),
      q({ question: "Answer not in options?", correct_answer: "Something else entirely" }),
      "not an object",
    ]);
    expect(outs).toHaveLength(1);
  });

  it("accepts a bare array payload and returns [] for junk", () => {
    expect(normalizeQuiz([q()])).toHaveLength(1);
    expect(normalizeQuiz({ questions: "nope" })).toEqual([]);
    expect(normalizeQuiz(null)).toEqual([]);
  });
});

describe("shuffle", () => {
  it("is a permutation and does not mutate its input", () => {
    const input = [1, 2, 3, 4, 5, 6];
    const out = shuffle(input);
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
