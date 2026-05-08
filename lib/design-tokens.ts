/**
 * Semantic design tokens for the fixed Sims-inspired product theme.
 * Use these in components that need consistent styling across the app.
 */
export const tokens = {
  page: 'min-h-screen bg-background px-4 py-4 text-foreground md:px-6',
  container: 'mx-auto flex max-w-[1600px] flex-col gap-4',
  card: 'rounded-2xl border border-border bg-card text-card-foreground shadow-sm',
  input:
    'min-h-12 rounded-xl border border-input bg-background px-4 py-3 text-sm font-semibold text-foreground outline-none transition focus:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 placeholder:text-muted-foreground',
  button:
    'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-50',
  primaryButton: 'border border-primary/25 bg-primary text-primary-foreground shadow-sm shadow-primary/15 hover:bg-primary/90',
  dangerButton: 'border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15',
  secondaryButton: 'border border-border bg-secondary text-secondary-foreground hover:bg-accent',
  ghostButton: 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
};

/** @deprecated Use `tokens` instead. Kept for backward compatibility during migration. */
export const adminTokens = tokens;
