const edgeSpaces = (text: string) => ({
  leading: text.match(/^[\t ]*/)?.[0] ?? '',
  trailing: text.match(/[\t ]*$/)?.[0] ?? '',
});

/**
 * Text the workspace stores for an edit: CRLF becomes LF and stray spaces or tabs at the edges are dropped, except
 * edges that equal the source's own ("Shiny Drapery " -> "Rèm Lấp Lánh "), which is what the edge_whitespace lint asks
 * for. Without the source the edges are always dropped.
 */
export function normalizeWorkspaceVietnameseTextForSave(value: string, sourceText?: string | null): string {
  const text = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const core = text.replace(/^[\t ]+|[\t ]+$/g, '');
  if (sourceText && core) {
    const { leading, trailing } = edgeSpaces(sourceText.replace(/\r\n?/g, '\n'));
    if (text === `${leading}${core}${trailing}`) return text;
  }
  return core;
}
