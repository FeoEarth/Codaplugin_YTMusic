import { type Client, origin } from './client'
import { errorCode } from './tree'

// Android's manual confirmation returns the initial origin. A completion
// permits one new player read. Never seed the isolated view with private
// cookies, consume its credentials or navigate to a URL from an error.
export async function verifyPlayback(api: Client, id: string) {
  if (typeof api.coda.ui.openWebSession !== 'function') return false
  const url = origin + '/watch?v=' + id
  api.check()
  try {
    const result = await api.coda.ui.openWebSession({
      url, title: api.text('player-verify-title'), finish: { button: api.text('player-verify-button') }
    })
    api.check()
    return result?.url === origin || result?.url === origin + '/' || result?.url === url
  } catch (e) {
    api.check()
    if (errorCode(e) === 'cancelled') api.fail('cancelled')
    // Existing Android hosts can restrict this method to auth@1.
    return false
  }
}
