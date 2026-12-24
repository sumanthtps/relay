import type { Job } from '../../../shared/dia'
import { api, safe, toast } from '../store'

export { api, safe }
export const openRun = async (job: Job, id?: string) => {
  const run = await safe(api.call('diaRun', job, id))
  if (run?.status === 'failed') toast(run.text)
}
