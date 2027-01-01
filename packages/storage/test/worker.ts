export default {
  fetch: () => new Response(null, { status: 404 }),
}

export { FileStore } from './file-store.js'
