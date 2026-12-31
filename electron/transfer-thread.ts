import { TransferError } from './transfer-path.js';
import { parentPort, workerData } from 'node:worker_threads';
import { prepareTransfer, type TransferWork, type Progress } from './transfer-files.js';
const port = parentPort!;
let lastPhase: Progress['phase'] | undefined,
  lastTime = 0;
function report(progress: Progress) {
  const now = performance.now();
  if (lastPhase === progress.phase && now - lastTime < 250 && progress.done !== progress.total) return;
  lastPhase = progress.phase;
  lastTime = now;
  port.postMessage({ progress });
}
try {
  const zipRead = await prepareTransfer(
    workerData as TransferWork,
    report,
    () =>
      new Promise((resolve) => {
        port.once('message', () => resolve());
        port.postMessage({ confirm: true });
      }),
  );
  port.postMessage({ ready: true, zipRead });
} catch (error) {
  port.postMessage({ problem: error instanceof TransferError ? error.problem : 'io' });
}
