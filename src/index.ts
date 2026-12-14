import { plugin } from './plugin'
import { signIn } from './signin'
import { verifyPlayback } from './web-verify'

export const activate = plugin(signIn, verifyPlayback)
