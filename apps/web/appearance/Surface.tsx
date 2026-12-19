import { createContext, useContext } from 'react'
import { useMediaUrl } from './media.ts'
import type { Theme } from './types.ts'
import { Background } from './Background.tsx'
import { defaultOpacity, pictures, type Region, type Scene } from './scenes.ts'

export type SceneMedia = {
  scene: Scene
  artwork: Theme['artwork']
  url: string | null
  kind: 'image' | 'video' | null
  playing: boolean
}
export const SceneContext = createContext<SceneMedia | null>(null)

export function Surface({ region }: { region: Region }) {
  const context = useContext(SceneContext)
  const local =
    context?.scene.layers[region].source === 'local' ? context.artwork[region] : undefined
  const localUrl = useMediaUrl(local?.id)
  if (!context) return null
  const { scene, url, kind, playing } = context
  const { source, blur, opacity } = scene.layers[region]
  if (
    source === 'through' &&
    !blur &&
    opacity === undefined &&
    (region === 'card' || (scene.layers.window.source === 'through' && scene.treatment === 'Theme'))
  )
    return null
  const picture =
    source === 'local' || source === 'through' || source === 'plain' || source === 'upload'
      ? null
      : pictures[source]
  const movie =
    picture && 'video' in picture && typeof picture.video === 'string' ? picture.video : null
  const custom = source === 'upload' || source === 'local'
  const media = source === 'local' ? localUrl : url
  const through = source === 'through'
  const solid = source === 'plain' || (custom && !media)
  return (
    <div
      aria-hidden="true"
      className="rk-art"
      data-region={region}
      data-solid={solid || undefined}
      style={
        {
          backdropFilter: through && blur ? `blur(${blur}px)` : undefined,
          '--art-cover': 1 - (opacity ?? defaultOpacity(region)) / 100,
        } as React.CSSProperties
      }
    >
      {!through && !solid && (
        <div
          className="rk-art-image"
          style={{
            filter: blur ? `blur(${blur}px)` : undefined,
            inset: -2 * blur,
            opacity: region === 'window' ? (opacity ?? 100) / 100 : undefined,
          }}
        >
          <Background
            backdropCss="transparent"
            backdropImageUrl={picture?.image ?? null}
            mediaKind={custom ? (local?.mediaKind ?? kind) : movie && playing ? 'video' : null}
            mediaUrl={custom ? media : playing ? movie : null}
            animateVideo={playing}
          />
        </div>
      )}
    </div>
  )
}
