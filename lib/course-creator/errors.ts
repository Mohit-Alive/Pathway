/**
 * Typed errors for the Course Creator. Route handlers map these to HTTP
 * statuses; messages are written to be shown to the learner as-is.
 */

/** The course/chapter does not exist or is not owned by the caller (404). */
export class CourseCreatorNotFoundError extends Error {
  constructor(message = "Course not found") {
    super(message);
    this.name = "CourseCreatorNotFoundError";
  }
}

/** The requested action is not valid in the current state (409). */
export class CourseCreatorConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CourseCreatorConflictError";
  }
}

/** The request body is well-formed but semantically wrong, e.g. a bad quiz answer (400). */
export class CourseCreatorValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CourseCreatorValidationError";
  }
}

/** Too many outline generations in a short window (429). */
export class CourseCreatorRateLimitError extends Error {
  constructor(message = "You are creating courses too quickly. Please wait a little while.") {
    super(message);
    this.name = "CourseCreatorRateLimitError";
  }
}
