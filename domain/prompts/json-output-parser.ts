// Local JSON output parser that replaces LangChain's `StructuredOutputParser.fromZodSchema(schema)`: the same
// format instructions byte for byte and the same accepted inputs and error text.
import { z } from 'zod';
import { parseAsync, type $ZodType, type output } from 'zod/v4/core';

const FORMAT_INSTRUCTIONS_HEAD = `You must format your output as a JSON value that adheres to a given "JSON Schema" instance.

"JSON Schema" is a declarative language that allows you to annotate and validate JSON documents.

For example, the example "JSON Schema" instance {{"properties": {{"foo": {{"description": "a list of test words", "type": "array", "items": {{"type": "string"}}}}}}, "required": ["foo"]}}
would match an object with one required property, "foo". The "type" property specifies "foo" must be an "array", and the "description" property semantically describes it as "a list of test words". The items within "foo" must be strings.
Thus, the object {{"foo": ["bar", "baz"]}} is a well-formatted instance of this example "JSON Schema". The object {{"properties": {{"foo": ["bar", "baz"]}}}} is not well-formatted.

Your output will be parsed and type-checked according to the provided schema instance, so make sure all fields in your output match the schema exactly and there are no trailing commas!

Here is the JSON Schema instance your output must adhere to. Include the enclosing markdown codeblock:
`;

// Kept so a parse failure's message (job failure reasons, logs) stays the same text as before the swap.
const PARSE_ERROR_SUFFIX =
  '\n\nTroubleshooting URL: https://docs.langchain.com/oss/javascript/langchain/errors/OUTPUT_PARSING_FAILURE/\n';

// The schema the model sees is the input side of the schema (before transforms), with every object closed.
function toPromptJsonSchema(schema: z.ZodType) {
  return z.toJSONSchema(schema, {
    io: 'input',
    override: (ctx) => {
      const json = ctx.jsonSchema as { type?: unknown; properties?: unknown; additionalProperties?: unknown };
      if (json.type === 'object' && json.properties) json.additionalProperties = false;
    },
  });
}

export function createJsonOutputParser<T extends z.ZodType & $ZodType>(schema: T) {
  return {
    getFormatInstructions(): string {
      return `${FORMAT_INSTRUCTIONS_HEAD}\`\`\`json\n${JSON.stringify(toPromptJsonSchema(schema))}\n\`\`\`\n`;
    },
    async parse(text: string): Promise<output<T>> {
      try {
        const trimmedText = text.trim();
        const escapedJson = (
          trimmedText.match(/^```(?:json)?\s*([\s\S]*?)```/)?.[1] ||
          trimmedText.match(/```json\s*([\s\S]*?)```/)?.[1] ||
          trimmedText
        )
          .replace(/"([^"\\]*(\\.[^"\\]*)*)"/g, (_match, capturedGroup: string) => `"${capturedGroup.replace(/\n/g, '\\n')}"`)
          .replace(/\n/g, '');
        return await parseAsync(schema, JSON.parse(escapedJson));
      } catch (error) {
        throw new Error(`Failed to parse. Text: "${text}". Error: ${error}${PARSE_ERROR_SUFFIX}`);
      }
    },
  };
}
