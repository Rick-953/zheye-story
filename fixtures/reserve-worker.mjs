import { parentPort, workerData } from 'node:worker_threads'
import { openStore } from '../lib/store.mjs'

const store = openStore(workerData.directory)
parentPort.postMessage({ ready: true })
Atomics.wait(new Int32Array(workerData.barrier), 0, 0)
try {
  store.reserve({ kind: 'text', name: 'Test', model: 'model' }, 'opening', 0.03, workerData.limits)
  parentPort.postMessage({ reserved: true })
} catch (error) {
  parentPort.postMessage({ reserved: false, status: error.status })
} finally {
  store.close()
}
