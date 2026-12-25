// Next calls register() once at server start. An error thrown here leaves the server up with a 500 on every request,
// so an invalid environment ends the process, as it does for the worker.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      await import('./lib/env');
    } catch (error) {
      console.error(error);
      process.exit(1);
    }
  }
}
