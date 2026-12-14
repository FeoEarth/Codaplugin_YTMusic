import type { SignIn } from './auth'
import { origin } from './client'
import { bridgeFailure, fail, selectCookies, webCookies } from './session'

// Android returns only the named cookies that apply to the initial site.
// Apple's name-only watcher also matches the Google identity provider, so
// wait for the user to finish after returning to YouTube Music there.
export const signIn: SignIn = async (coda, check) => {
  const android = String(coda.device.platform) === 'android'
  let result
  try {
    result = await coda.ui.openWebSession(android ? {
      url: origin + '/',
      title: coda.i18n.text('login'),
      finish: { cookie: webCookies.slice() }
    } : {
      url: 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent(origin),
      title: coda.i18n.text('return-to-music'),
      finish: { button: coda.i18n.text('finish-login') }
    })
  } catch (e) {
    check()
    return bridgeFailure(coda, e, 'login-failed')
  }
  check()
  if (typeof result?.url !== 'string' || !/^https:\/\/music\.youtube\.com(?::443)?(?:[/?#]|$)/i.test(result.url)) {
    return fail(coda, 'login-incomplete')
  }
  return selectCookies(coda, result.cookies, false)
}
