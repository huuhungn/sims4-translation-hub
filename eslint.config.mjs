import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { readdirSync, readFileSync } from "node:fs";

// Layer boundaries: dependency rules 1-7 of docs/refactor/AUDIT-SUMMARY.md, errors in every file.
// tests/architecture/boundary-lint.test.ts also refuses a violation that an eslint-disable comment hides.

const code = (folder) => `${folder}/**/*.{ts,tsx,js,mjs}`;
const RELATIVE_UP = "(?:\\./)?(?:\\.\\./)+";
const inside = (...paths) => `^(?:@/|${RELATIVE_UP})(?:${paths.join("|")})(?:/|$)`;

// lib modules that need Node, the environment, the DB, Redis or a service at runtime.
// shortcut: kept by hand, add a new server-only lib module here; the test only checks that every name still exists.
export const SERVER_ONLY_LIB = [
  "admin-session", "community-tm-import", "context-provider", "env", "env-loader", "env-loader-config",
  "evaluation-metadata", "evaluation-model", "job-cancellation",
  "lint-dismissal", "package-writer", "queue", "runtime-paths", "translation-draft-model",
];

const noScripts = {
  regex: "^(?:@/|(?:\\.{1,2}/)+)scripts/",
  message: "Nothing outside scripts/ imports scripts/ (rule 7).",
};
const NEXT = "^next(?:/|$)";
// A file directly under app/ reaches the routes with `./api/`, which inside() does not match.
const ROUTES = `${inside("(?:app/)?api")}|^\\./api/`;

// A pure layer names what it may import; anything else is refused. `types` folders are allowed for `import type` only.
const pureLayer = (folder, { packages, types, message }) => [
  {
    regex:
      `^(?!\\.|@/(?:${[folder, ...types].join("|")})(?:/|$)|(?:${packages.join("|")})$)|` +
      `^${RELATIVE_UP}(?:app|components|data|db|hooks|lib|mcp|scripts|services|tests|workers)(?:/|$)`,
    message,
  },
  { regex: inside(...types), allowTypeImports: true, message: `${message} Use \`import type\` here.` },
];
const domainLayer = (...morePackages) =>
  pureLayer("domain", {
    packages: ["zod(?:/.*)?", "node:(?:buffer|crypto|path|zlib)", ...morePackages],
    types: ["contracts", "types"],
    message: "domain/ imports only domain/, zod, pure Node built-ins, and types from types/ and contracts/ (rule 1).",
  });

// A page without `use client` is a server component: it may call a service, but not the DB. Read from the files, so a page
// that becomes client code gets the client rule again. Only pages: a client file may import any other file under app/.
const serverPages = readdirSync(new URL("./app/", import.meta.url), { recursive: true })
  .map((file) => `app/${file.replaceAll("\\", "/")}`)
  .filter((file) => file.endsWith("/page.tsx"))
  .filter((file) => !/^\s*["']use client["']/m.test(readFileSync(new URL(`./${file}`, import.meta.url), "utf8")))
  .map((file) => file.replace(/[[\]]/g, "\\$&")); // `[id]` route folders are not glob character classes

// `import()` is matched by the same patterns, because no-restricted-imports does not look at it.
function boundary(files, patterns, ignores = []) {
  const rules = {
    "no-restricted-imports": ["error", { patterns }],
    "no-restricted-syntax": [
      "error",
      ...patterns.map(({ regex, message }) => {
        const re = `/${regex.replaceAll("/", "\\x2F")}/`;
        return {
          selector:
            `ImportExpression[source.value=${re}], ` +
            `ImportExpression > TemplateLiteral.source[expressions.length=0] > TemplateElement[value.cooked=${re}]`,
          message,
        };
      }),
    ],
  };
  return { files, ignores: ["**/*.test.{ts,tsx}", ...ignores], rules };
}

// For one file the last matching entry wins, so each entry repeats noScripts.
const boundaries = [
  boundary(["**/*.{ts,tsx,js,mjs}"], [noScripts], ["scripts/**", "tests/**"]),
  boundary([code("domain")], domainLayer()),
  // The one parser package allowed in domain/ (ruling in issue #98, W5-02): pure and without I/O.
  boundary(["domain/stbl/xml-codec.ts"], domainLayer("fast-xml-parser")),
  boundary([code("contracts")], pureLayer("contracts", {
    packages: ["zod(?:/.*)?"],
    types: ["domain", "types"],
    message: "contracts/ imports only zod, and types from domain/ and types/ (rule 2).",
  })),
  boundary([code("lib"), code("db")], [
    {
      regex: `${inside("app", "components", "hooks", "services", "workers")}|${NEXT}`,
      message: "lib/ and db/ never import services/, workers/, UI code or next (rule 3).",
    },
    noScripts,
  ]),
  boundary([code("services")], [
    {
      regex: `${inside("app", "components", "hooks", "workers")}|${NEXT}`,
      message: "services/ never imports workers/, UI code or next (rule 4).",
    },
    noScripts,
  ]),
  boundary([code("workers")], [
    {
      regex: `${inside("app", "components", "hooks")}|${NEXT}`,
      message: "workers/ never imports UI code or next (SPEC G5).",
    },
    noScripts,
  ]),
  boundary([code("app/api")], [
    {
      regex: `${inside("db")}|^drizzle-orm(?:/|$)`,
      message: "An API route calls a service instead of the DB (rule 5).",
    },
    noScripts,
  ]),
  boundary([code("app"), code("components"), code("hooks")], [
    {
      regex:
        `${ROUTES}|${inside("services", "db", `lib/(?:${SERVER_ONLY_LIB.join("|")})`)}|^drizzle-orm(?:/|$)`,
      allowTypeImports: true,
      message: "Client code imports only types from app/api/, services/, the DB and server-only lib/ modules (rule 6).",
    },
    noScripts,
  ], [code("app/api")]),
  boundary(serverPages, [
    {
      regex: `${inside("db")}|^drizzle-orm(?:/|$)`,
      allowTypeImports: true,
      message: "A server page calls a service instead of the DB (rule 6).",
    },
    {
      regex: ROUTES,
      allowTypeImports: true,
      message: "A server page calls a service instead of importing from app/api/ (rule 6).",
    },
    noScripts,
  ]),
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...boundaries,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".agent/**",
    ".agentMemory/**",
    ".omx/**",
    ".playwright-mcp/**",
    ".understand-anything/**",
    "mcp/**/dist/**",
    "mcp/**/node_modules/**",
    "scratch/**",
    "test-*.js",
  ]),
]);

export default eslintConfig;
