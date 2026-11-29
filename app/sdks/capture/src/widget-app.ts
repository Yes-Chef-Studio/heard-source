// Entry point of the on-demand half of the script-tag build (dist/widget/app.<hash>.js). It only
// publishes the widget for the loader to pick up, and starts nothing by itself.
import { bundledWidget } from "./runtime/bundled-widget"
import { WIDGET_APP_GLOBAL, type WidgetAppScope } from "./runtime/script-widget"

if (typeof window !== "undefined") {
  ;(window as WidgetAppScope)[WIDGET_APP_GLOBAL] = bundledWidget
}
