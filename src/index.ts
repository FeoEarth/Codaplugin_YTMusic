import { plugin } from './plugin'
import { signIn } from './signin'

export const activate = plugin(signIn)
