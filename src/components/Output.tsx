import { OutputVolume } from './TopBar'

/** The Output window: the overall volume and its level. Effects live on pads and clips. */
export function Output() {
  return (
    <div className="output">
      <OutputVolume light />
    </div>
  )
}
