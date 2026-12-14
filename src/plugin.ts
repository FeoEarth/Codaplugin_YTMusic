import type { Activate, Capabilities, SourceDefinition } from '../sdk/coda'
import { authentication, type SignIn } from './auth'
import { catalog } from './catalog'
import { Client } from './client'
import { comments } from './comments'
import { discovery } from './discovery'
import { library, mutations } from './library'
import { lyrics } from './lyrics'
import { officialPlayer } from './official'
import { playback, type Verification } from './playback'
import { search } from './search'

function music(api: Client, verify?: Verification): Capabilities {
  const official = officialPlayer(api)
  return {
    ...search(api, official), ...discovery(api), ...playback(api, official, verify),
    'catalog@1': catalog(api), 'library@1': library(api), 'mutations@1': mutations(api),
    'lyrics@1': lyrics(api), 'coda.comments@1': comments(api)
  }
}

export const plugin = (signIn: SignIn, web?: Verification): Activate => coda => {
  const verify = String(coda.device.platform) === 'android' ? web : undefined
  let current = new Client(coda)
  const { auth, close } = authentication(coda, signIn, login => {
    current.dispose()
    current = new Client(coda, login)
    // Both v1 preload scripts dispatch through the registered definition.
    source.capabilities = { 'auth@1': auth, ...music(current, verify) }
  })
  const source: SourceDefinition = {
    id: 'youtube-music', capabilities: { 'auth@1': auth, ...music(current, verify) }
  }
  coda.sources.register(source)
  return () => { close(); current.dispose() }
}
