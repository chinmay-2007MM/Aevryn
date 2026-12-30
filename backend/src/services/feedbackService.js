import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const defaultFeedbackDir = path.resolve(__dirname, '..', '..', 'tmp', 'feedback');

export const ALLOWED_FEEDBACK_CATEGORIES = new Set([
  'bug',
  'feature',
  'accuracy',
  'ui_ux',
  'performance',
  'general',
]);

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export class FeedbackValidationError extends Error {
  constructor(message, code = 'INVALID_FEEDBACK', statusCode = 400) {
    super(message);
    this.name = 'FeedbackValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function validateFeedbackPayload(raw = {}) {
  if (!raw || typeof raw !== 'object') {
    throw new FeedbackValidationError('Feedback payload must be an object.');
  }

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name.length < 2 || name.length > 100) {
    throw new FeedbackValidationError('Please provide your name (2 to 100 characters).', 'INVALID_NAME');
  }

  const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new FeedbackValidationError('Please provide a valid email address.', 'INVALID_EMAIL');
  }

  const category = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
  if (!ALLOWED_FEEDBACK_CATEGORIES.has(category)) {
    throw new FeedbackValidationError(
      'Please select a valid feedback category.',
      'INVALID_CATEGORY'
    );
  }

  let rating = null;
  if (raw.rating !== undefined && raw.rating !== null && raw.rating !== '') {
    const parsed = Number(raw.rating);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
      throw new FeedbackValidationError('Rating must be a whole number between 1 and 5.', 'INVALID_RATING');
    }
    rating = parsed;
  }

  const subject = typeof raw.subject === 'string' ? raw.subject.trim() : '';
  if (subject.length < 3 || subject.length > 120) {
    throw new FeedbackValidationError(
      'Please enter a short subject (3 to 120 characters).',
      'INVALID_SUBJECT'
    );
  }

  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (message.length < 10 || message.length > 4000) {
    throw new FeedbackValidationError(
      'Please provide detailed feedback (10 to 4000 characters).',
      'INVALID_MESSAGE'
    );
  }

  let repositoryUrl = null;
  if (typeof raw.repositoryUrl === 'string' && raw.repositoryUrl.trim()) {
    const candidate = raw.repositoryUrl.trim();
    if (candidate.length > 300) {
      throw new FeedbackValidationError(
        'Repository URL must be 300 characters or fewer.',
        'INVALID_REPOSITORY_URL'
      );
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(candidate);
    } catch {
      throw new FeedbackValidationError(
        'Please enter a valid http(s) repository URL or leave it blank.',
        'INVALID_REPOSITORY_URL'
      );
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new FeedbackValidationError(
        'Repository URL must start with http:// or https://.',
        'INVALID_REPOSITORY_URL'
      );
    }
    repositoryUrl = parsedUrl.toString();
  }

  const page =
    typeof raw.page === 'string' && raw.page.trim()
      ? raw.page.trim().slice(0, 100)
      : null;

  return {
    name,
    email,
    category,
    rating,
    subject,
    message,
    repositoryUrl,
    page,
  };
}

export async function recordFeedbackSubmission(payload, options = {}) {
  const validated = validateFeedbackPayload(payload);
  const feedbackDir = options.feedbackDir ? path.resolve(options.feedbackDir) : defaultFeedbackDir;
  const userId = typeof options.userId === 'string' ? options.userId : null;

  const entry = {
    id: crypto.randomUUID(),
    submittedAt: new Date().toISOString(),
    status: 'received',
    userId,
    ...validated,
  };

  await fs.mkdir(feedbackDir, { recursive: true });
  const filePath = path.join(feedbackDir, 'submissions.jsonl');
  await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');

  return {
    id: entry.id,
    submittedAt: entry.submittedAt,
    category: entry.category,
    status: entry.status,
  };
}
