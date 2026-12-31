import { WriteJob as RecordRunJob } from '../app/jobs/write_job.js'

export default schedule((every) => {
  every.day({ at: '06:00' }).run(WriteJob, { id: 40 })
  every.cron('0 6 * * *').run(RecordRunJob, { id: 41 })
  every.cron('0 9 * * mon').run(WriteJob, { id: 42 })
})
