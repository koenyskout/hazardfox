import { Base, defineKind, Id } from '../base/ids'

export interface Loss extends Base<'loss', Id<'loss'>> {
  kind: 'loss'
}

declare module '../base/ids' {
  interface ItemKinds { loss: Loss }
}

defineKind<'loss'>({ kind: 'loss', name: 'Loss', tree: true, prefix: 'L', defaults: () => ({}) })
