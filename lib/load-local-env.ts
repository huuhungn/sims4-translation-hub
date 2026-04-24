export function loadLocalEnvFile(): void {
  const loadEnvFile = (process as NodeJS.Process & {
    loadEnvFile?: (path?: string) => void;
  }).loadEnvFile;

  if (typeof loadEnvFile === 'function') {
    try {
      loadEnvFile('.env');
    } catch {
      // Ignore missing local env files for environments that inject vars externally.
    }
  }
}
