// Plesk's Node.js loader can start a CommonJS file. The application uses ES modules.
import('./server.ts')
  .then(({ startServer }) => startServer({ useBundledModelOnStartup: true }))
  .catch((error) => {
    console.error('DockSense startup failed:', error);
    process.exitCode = 1;
  });
