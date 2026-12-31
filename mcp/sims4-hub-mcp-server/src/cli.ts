#!/usr/bin/env node

// Read-only command line for the hub. It shares the MCP server's HTTP client, so both use the same env and errors.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Sims4HubClient, Sims4HubHttpError, type ApiEnvelope, type QueryValue } from './http-client.js';

export const USAGE = `Usage: npm run hub -- <command> [options]

  health                 Is the hub up, with its database and Redis?
  stats                  Dashboard numbers
  search <text>          Workspace rows   [--status approved] [--pack EP01] [--page 2]
  show <row id>          One workspace row
  dict <text>            Game dictionary, 3 characters or more   [--page 2]
  term <text>            Glossary terms   [--status accepted]
  jobs                   Background jobs
  queue                  Translation and scoring queues
  get </api/path> [k=v]  Any other read-only route

  --limit <n>   Rows to return (default 20)
  --json        Print the whole answer as JSON`;

type Request = { path: string; query?: Record<string, QueryValue> };
type Options = { limit?: string; page?: string; status?: string; pack?: string[] };

export class UsageError extends Error {}

export function buildRequest(command: string | undefined, args: string[], options: Options): Request {
  const text = args.join(' ').trim();
  const needText = (what: string) => {
    if (!text) throw new UsageError(`${command} needs ${what}.`);
    return text;
  };
  const paging = { limit: options.limit ?? '20', page: options.page };

  switch (command) {
    case 'health':
      return { path: '/api/health' };
    case 'stats':
      return { path: '/api/dashboard/metrics' };
    case 'search':
      return {
        path: '/api/workspace/strings',
        query: { ...paging, search: needText('a text'), status: options.status, packs: options.pack, deferCounts: '1' },
      };
    case 'show':
      return { path: `/api/workspace/strings/${encodeURIComponent(needText('a row id'))}` };
    case 'dict':
      return { path: '/api/dictionary/search', query: { ...paging, q: needText('a text') } };
    case 'term':
      return {
        path: '/api/glossary',
        query: { query: needText('a text'), status: options.status ?? 'accepted', page: paging.page, pageSize: paging.limit },
      };
    case 'jobs':
      return { path: '/api/ops/jobs', query: { limit: paging.limit } };
    case 'queue':
      return { path: '/api/workspace/queue-status' };
    case 'get': {
      const [path = '', ...pairs] = args;
      if (!path.startsWith('/api/')) throw new UsageError('get needs a path that starts with /api/.');
      return { path, query: Object.fromEntries(pairs.map(splitPair)) };
    }
    default:
      throw new UsageError(command ? `Unknown command: ${command}` : 'No command given.');
  }
}

function splitPair(pair: string): [string, string] {
  const at = pair.indexOf('=');
  if (at < 1) throw new UsageError(`Expected key=value, got: ${pair}`);
  return [pair.slice(0, at), pair.slice(at + 1)];
}

const asText = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

/** One line per row for the lists of texts; anything else is printed as JSON. */
export function formatAnswer(command: string, envelope: ApiEnvelope): string {
  // The dictionary wraps its rows in { items }.
  const rows = (envelope.data as { items?: unknown } | undefined)?.items ?? envelope.data;
  if (!Array.isArray(rows) || !['search', 'dict', 'term'].includes(command)) {
    return JSON.stringify(envelope.data ?? envelope, null, 2);
  }
  if (rows.length === 0) return 'No match.';
  return rows
    .map((row: Record<string, unknown>) => {
      const id = String(row.id ?? row.instanceId ?? '');
      const source = asText(row.sourceText) || asText(row.englishText) || asText(row.englishTerm) || asText(row.text);
      const target = asText(row.vietnameseText) || asText(row.vietnameseTerm);
      const note = asText(row.displayStatus) || asText(row.pack);
      return [id, note, source, target].filter(Boolean).join(' | ');
    })
    .join('\n');
}

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      limit: { type: 'string' },
      page: { type: 'string' },
      status: { type: 'string' },
      pack: { type: 'string', multiple: true },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return;
  }
  const [command, ...args] = positionals;
  const { path, query } = buildRequest(command, args, values);
  const envelope = await new Sims4HubClient({ editorId: 'sims4-hub-cli' }).get(path, query);
  console.log(values.json ? JSON.stringify(envelope, null, 2) : formatAnswer(command, envelope));
}

// An installed bin is a link, while import.meta.url is the real path.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    const isUsage = error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    console.error(error instanceof Error ? error.message : String(error));
    if (error instanceof Sims4HubHttpError && error.status === 503) console.error(JSON.stringify(error.payload));
    if (isUsage) console.error(`\n${USAGE}`);
    process.exitCode = isUsage ? 2 : 1;
  });
}
