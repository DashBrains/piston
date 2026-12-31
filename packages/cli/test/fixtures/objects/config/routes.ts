export default routes((r) => {
  r.get('/counters/:name', CountersController, 'show')
  r.post('/counters/:name', CountersController, 'increment')
  r.post('/counters/:name/queue', CountersController, 'queue')
  r.get('/errors/:kind', CountersController, 'fail')
})
