import { bindings, defineWorker } from '../../../dist/config/index.js'

export default {
  worker: defineWorker({
    name: 'jobs-fixture',
    env: {
      JOBS: bindings.queue({ name: 'shop-work' }),
      FAILED_JOBS: bindings.queue({ name: 'shop-failures' }),
    },
  }),
}
