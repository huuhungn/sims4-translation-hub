// Next calls register() once at server start: an invalid environment stops the web server here, not on a later request.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./lib/env');
  }
}
