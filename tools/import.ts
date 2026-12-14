import { plugin } from '../src/plugin'
import { fail, selectCookies } from '../src/session'
import { pick } from './pick'

export const activate = plugin(async (coda, check) => {
  const file = await pick(coda, check, 'pick-session')
  check()
  if (Array.isArray(file)) return selectCookies(coda, file, true)
  if (Object.keys(file).some(k => k !== 'cookies' && k !== 'authUser') || !Array.isArray(file.cookies)) {
    return fail(coda, 'session-file')
  }
  return selectCookies(coda, file.cookies, true, file.authUser)
})
