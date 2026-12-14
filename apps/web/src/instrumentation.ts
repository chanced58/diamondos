export async function register(): Promise<void> {
  // Written as a direct NEXT_RUNTIME check so Next drops the Node-only module
  // (it reads node:v8) from the Edge build.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerNode } = await import('./instrumentation-node');
    await registerNode();
  }
}
