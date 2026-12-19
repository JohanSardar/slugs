import { useApp } from '../client.ts'
import { floatingCanvas, stopFloating } from './Floating.tsx'
import { paint, usePreviews } from './preview.ts'
import './computers.css'

export default function FloatingFeed({ floating }: { floating: { id: string; name: string } }) {
  const { toast } = useApp()
  usePreviews(
    [floating.id],
    (_, image) => {
      const canvas = floatingCanvas()
      if (canvas) paint(canvas, image)
    },
    (_, problem) => {
      // A frozen frame would look live. Close the floating view and say why.
      toast(floating.name + ' · ' + problem)
      void stopFloating().catch(() => {})
    },
    undefined,
    true,
  )
  return null
}
