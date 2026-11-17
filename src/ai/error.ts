import type { ErrorCode } from '../shared/types';

/** The only thing the AI layer throws. The background turns `code` into the sentence the student reads. */
export class AiError extends Error {
  constructor(public code: ErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'AiError';
  }
}
