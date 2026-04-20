/**
 * Base application error with an HTTP status code.
 * All custom errors extend this to enable centralized error handling
 * in API routes via a single `instanceof AppError` check.
 */
export class AppError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 500,
    public readonly code: string = 'INTERNAL_ERROR'
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class NotFoundError extends AppError {
  constructor(entity: string, id: string | number) {
    super(`${entity} with id '${id}' not found`, 404, 'NOT_FOUND');
    this.name = 'NotFoundError';
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400, 'VALIDATION_ERROR');
    this.name = 'ValidationError';
  }
}

export class DatabaseError extends AppError {
  constructor(message: string, public readonly originalError?: unknown) {
    super(message, 500, 'DATABASE_ERROR');
    this.name = 'DatabaseError';
  }
}

export class OllamaError extends AppError {
  constructor(message: string, public readonly originalError?: unknown) {
    super(message, 502, 'OLLAMA_ERROR');
    this.name = 'OllamaError';
  }
}

/**
 * Formats any error into a consistent API response shape.
 * Hides internal details in production.
 */
export function formatErrorResponse(error: unknown): {
  error: { code: string; message: string };
  status: number;
} {
  if (error instanceof AppError) {
    return {
      error: { code: error.code, message: error.message },
      status: error.statusCode,
    };
  }

  const message =
    process.env.NODE_ENV === 'production'
      ? 'An unexpected error occurred'
      : error instanceof Error
        ? error.message
        : 'Unknown error';

  return {
    error: { code: 'INTERNAL_ERROR', message },
    status: 500,
  };
}
