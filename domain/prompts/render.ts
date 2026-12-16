// Local f-string renderer that replaces LangChain's `PromptTemplate.fromTemplate(...).format(...)` with the same
// output: `{name}` is a variable, `{{` and `}}` are literal braces, and substituted values are never re-parsed.
// Render errors drop LangChain's INVALID_PROMPT_INPUT troubleshooting suffix on purpose: the templates are fixed
// constants and every call site passes every variable (the golden tests render each site), so none can reach a job.

type TemplateNode = { type: 'literal'; text: string } | { type: 'variable'; name: string };

function parseTemplate(template: string): TemplateNode[] {
  const nodes: TemplateNode[] = [];
  const nextBracket = (brackets: string, start: number) => {
    for (let i = start; i < template.length; i += 1) {
      if (brackets.includes(template[i])) return i;
    }
    return -1;
  };
  let i = 0;
  while (i < template.length) {
    if (template[i] === '{' && template[i + 1] === '{') {
      nodes.push({ type: 'literal', text: '{' });
      i += 2;
    } else if (template[i] === '}' && template[i + 1] === '}') {
      nodes.push({ type: 'literal', text: '}' });
      i += 2;
    } else if (template[i] === '{') {
      const end = nextBracket('}', i);
      if (end < 0) throw new Error("Unclosed '{' in template.");
      nodes.push({ type: 'variable', name: template.slice(i + 1, end) });
      i = end + 1;
    } else if (template[i] === '}') {
      throw new Error("Single '}' in template.");
    } else {
      const next = nextBracket('{}', i);
      nodes.push({ type: 'literal', text: next < 0 ? template.slice(i) : template.slice(i, next) });
      i = next < 0 ? template.length : next;
    }
  }
  return nodes;
}

export function renderPromptTemplate(template: string, values: Record<string, unknown>): string {
  return parseTemplate(template).reduce((result, node) => {
    if (node.type === 'literal') return result + node.text;
    if (!(node.name in values)) throw new Error(`(f-string) Missing value for input ${node.name}`);
    const value = values[node.name];
    return result + (typeof value === 'string' ? value : JSON.stringify(value));
  }, '');
}
