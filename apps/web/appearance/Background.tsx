import { useEffect, useRef } from 'react'

export type BackgroundProps = {
  backdropCss: string
  backdropImageUrl: string | null
  mediaUrl: string | null
  mediaKind: 'image' | 'video' | null
  animateVideo: boolean
}

export function Background({
  backdropCss,
  backdropImageUrl,
  mediaUrl,
  mediaKind,
  animateVideo,
}: BackgroundProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (animateVideo) {
      const playResult = video.play()
      if (playResult && typeof playResult.catch === 'function') {
        playResult.catch(() => {})
      }
    } else {
      video.pause()
    }
  }, [animateVideo, mediaUrl])

  const customMediaActive = Boolean(mediaUrl && mediaKind)
  return (
    <div
      className="rk-ap-bg"
      aria-hidden="true"
      data-media={customMediaActive ? mediaKind : backdropImageUrl ? 'preset-image' : 'none'}
    >
      <div className="rk-ap-bg-base" style={{ background: backdropCss }} />
      {!customMediaActive && backdropImageUrl ? (
        <img className="rk-ap-bg-media" src={backdropImageUrl} alt="" decoding="async" />
      ) : null}
      {mediaUrl && mediaKind === 'image' ? (
        <img className="rk-ap-bg-media" src={mediaUrl} alt="" decoding="async" />
      ) : null}
      {mediaUrl && mediaKind === 'video' ? (
        <video
          ref={videoRef}
          className="rk-ap-bg-media"
          src={mediaUrl}
          muted
          loop
          playsInline
          autoPlay={animateVideo}
          preload="auto"
          onLoadedData={(event) => {
            if (!animateVideo) {
              event.currentTarget.pause()
              if (event.currentTarget.currentTime === 0) {
                event.currentTarget.currentTime = 0.001
              }
            }
          }}
        />
      ) : null}
    </div>
  )
}
