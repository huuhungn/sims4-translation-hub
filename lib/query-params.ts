import { z } from 'zod';

// z.coerce.boolean() turns the string "false" into true, so query-string flags need an explicit parser.
export const optionalBooleanQuerySchema = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .optional();
