import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AppError, DatabaseError } from '@/lib/errors';

export type ApiErrorPayload = {
  code: string;
  message: string;
  details?: unknown;
};

export type ApiSuccess<T> = {
  success: true;
  data: T;
};

export type ApiFailure = {
  success: false;
  error: ApiErrorPayload;
};

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiSuccess<T>> {
  return NextResponse.json({ success: true, data }, init);
}

export function fail(error: unknown, init?: ResponseInit): NextResponse<ApiFailure> {
  const { payload, status } = toApiError(error);
  console.error('[api]', error);
  return NextResponse.json({ success: false, error: payload }, { status, ...init });
}

export async function parseJson<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema
): Promise<z.infer<TSchema>> {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    throw new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON');
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw parsed.error;
  }

  return parsed.data;
}

export function toApiError(error: unknown): { payload: ApiErrorPayload; status: number } {
  if (error instanceof z.ZodError) {
    return {
      status: 400,
      payload: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        details: error.issues.map((issue) => ({
          path: issue.path,
          code: issue.code,
          message: issue.message,
        })),
      },
    };
  }

  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      payload: {
        code: error.code,
        message: error.message,
        details:
          error instanceof DatabaseError && process.env.NODE_ENV !== 'production'
            ? serializeError(error.originalError)
            : undefined,
      },
    };
  }

  return {
    status: 500,
    payload: {
      code: 'INTERNAL_ERROR',
      message:
        process.env.NODE_ENV === 'production'
          ? 'An unexpected error occurred.'
          : error instanceof Error
            ? error.message
            : 'Unknown error.',
      details: process.env.NODE_ENV === 'production' ? undefined : serializeError(error),
    },
  };
}

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }

  return error === undefined ? undefined : String(error);
}
