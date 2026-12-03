import { canRecordScreen } from "../../../media/display-capture"
import { Button } from "../components/primitives/button"

export function ChooserSection(props: {
  busy: boolean
  onStartVideo: () => void
  onTakeScreenshot: () => void
}): React.JSX.Element {
  // Heard: phones and tablets can't record the screen; offer the screenshot only.
  const canRecord = canRecordScreen()
  return (
    <section className="grid gap-4 p-5 pt-6">
      <div className="grid gap-1 pr-8">
        <p className="m-0 font-semibold text-base">Report an issue</p>
        <p className="m-0 text-muted-foreground text-sm">
          {canRecord
            ? "Take a screenshot to mark up, or record a short video."
            : "Take a screenshot to mark up. Screen recording isn't available on phones and tablets."}
        </p>
      </div>
      <div className={canRecord ? "grid grid-cols-2 gap-2" : "grid gap-2"}>
        {canRecord ? (
          <Button
            className="w-full"
            disabled={props.busy}
            onClick={props.onStartVideo}
            type="button"
          >
            Record video
          </Button>
        ) : null}
        <Button
          className="w-full"
          disabled={props.busy}
          onClick={props.onTakeScreenshot}
          type="button"
          variant={canRecord ? "outline" : "primary"}
        >
          Take screenshot
        </Button>
      </div>
    </section>
  )
}
