import { bindings, defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'storage-fixture',
    env: {
      SECRET_KEY: bindings.text('piston-storage-fixture-test-secret-key'),
    },
  }),
}
