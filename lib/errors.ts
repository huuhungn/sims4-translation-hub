import { z } from 'zod';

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

/** The message of a thrown value, which need not be an Error. */
export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

  if (error instanceof z.ZodError) {
    return {
      error: { code: 'VALIDATION_ERROR', message: 'Request validation failed.' },
      status: 400,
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

function serializeDebugError(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }

  return {
    name: 'NonError',
    message: String(error),
  };
}

/**
 * Temporary debug formatter for upload endpoints where production masking
 * blocks diagnosis of database or payload failures.
 */
export function formatDebugErrorResponse(error: unknown): {
  error: {
    code: string;
    message: string;
    name: string;
    stack?: string;
    issues?: z.core.$ZodIssue[];
    errors?: z.core.$ZodIssue[];
    originalError?: {
      name: string;
      message: string;
      stack?: string;
    };
  };
  status: number;
} {
  if (error instanceof z.ZodError) {
    return {
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        name: error.name,
        stack: error.stack,
        issues: error.issues,
        errors: error.issues,
      },
      status: 400,
    };
  }

  const debugError = serializeDebugError(error);

  if (error instanceof AppError) {
    return {
      error: {
        code: error.code,
        message: error.message,
        name: error.name,
        stack: error.stack,
        originalError:
          error instanceof DatabaseError && error.originalError
            ? serializeDebugError(error.originalError)
            : undefined,
      },
      status: error.statusCode,
    };
  }

  return {
    error: {
      code: 'INTERNAL_ERROR',
      ...debugError,
    },
    status: 500,
  };
}
