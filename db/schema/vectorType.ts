import { customType } from 'drizzle-orm/pg-core';
import { EMBEDDING_VECTOR_DIMENSIONS, EMBEDDING_VECTOR_SQL_TYPE } from '../../lib/embedding-config';

/**
 * Shared pgvector type for the active Ollama embedding model.
 */
export const vector4096 = customType<{ data: number[]; driverParam: string }>({
  dataType() {
    return EMBEDDING_VECTOR_SQL_TYPE;
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: unknown): number[] {
    const str = String(value);
    return str
      .replace(/[\[\]]/g, '')
      .split(',')
      .map(Number);
  },
});

export const vectorDimensions = EMBEDDING_VECTOR_DIMENSIONS;
