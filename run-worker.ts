import { evaluationWorker } from './workers/evaluation.worker';

console.log('Starting BullMQ background worker standalone process...');

// The worker is already initialized in evaluation.worker.ts, 
// so importing it starts it. We just need to catch errors gracefully.
evaluationWorker.on('error', (err) => {
  console.error('[Worker Error]:', err);
});

// Handle graceful shutdowns
const gracefulShutdown = async () => {
  console.log('Shutting down worker...');
  await evaluationWorker.close();
  process.exit(0);
};

process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);
