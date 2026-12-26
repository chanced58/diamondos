/** Server start-up checks. Loaded only in the Node.js runtime (see instrumentation.ts). */
export async function registerNode(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return;

  try {
    const { findMissingEnv, REQUIRED_ENV, RECOMMENDED_ENV } = await import('./lib/env/required-env');

    const missing = findMissingEnv(process.env, REQUIRED_ENV);
    if (missing.length > 0) {
      const { reportError } = await import('./lib/errors/report-error');
      reportError('config', 'Missing required environment variables', { details: { missing } });
    }

    const missingRecommended = findMissingEnv(process.env, RECOMMENDED_ENV);
    if (missingRecommended.length > 0) {
      console.warn(`Missing recommended environment variables: ${missingRecommended.join(', ')}`);
    }
  } catch (error) {
    console.error('Startup configuration check failed', error);
  }

  try {
    const { startMemoryWatch } = await import('./lib/errors/memory-watch');
    const { reportError } = await import('./lib/errors/report-error');
    startMemoryWatch((details) => {
      console.warn(`[memory] heap near limit ${JSON.stringify(details)}`);
      reportError('server.memory', 'Server memory is near its limit', { details });
    });
  } catch (error) {
    console.error('Memory watch failed to start', error);
  }
}
