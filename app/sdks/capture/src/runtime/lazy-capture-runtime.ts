import type {
  CaptureInitOptions,
  CaptureRuntimeConfig,
  CaptureRuntimeController,
  CaptureSubmissionDraft,
  CaptureSubmitResult,
  CaptureSubmitTransport,
} from "../types"
import { mountCaptureLauncher } from "../ui/mount-capture-launcher"
import {
  normalizeHost,
  normalizeKey,
  normalizeSubmitPath,
  normalizeZIndex,
} from "../utils"
import type { CaptureSdkRuntime } from "./capture-runtime"
import type { FullWidgetSource } from "./full-widget"
import {
  getSiteCheck,
  getSiteColor,
  isSiteAllowed,
  warmRenderer,
} from "./site-check"
import type { SpeculativeCapture } from "./speculative-capture"

type MountedCaptureLauncher = ReturnType<typeof mountCaptureLauncher>

export class LazyCaptureSdkRuntime implements CaptureRuntimeController {
  private runtimeConfig: CaptureRuntimeConfig | null = null
  private initOptions: CaptureInitOptions | null = null
  private submitTransport: CaptureSubmitTransport | undefined
  private mountedTarget: HTMLElement | null = null
  private mountedLauncher: MountedCaptureLauncher | null = null
  private eagerRuntime: CaptureSdkRuntime | null = null
  private eagerRuntimePromise: Promise<CaptureSdkRuntime> | null = null
  private lifecycleVersion = 0
  // Heard: a screenshot started when the launcher was pressed, before the full runtime exists.
  // Handed to the full runtime when the click that follows opens it.
  private speculation: SpeculativeCapture | null = null

  private readonly source: FullWidgetSource

  // Imports none of the full widget itself (types only), so that the script-tag loader, which is
  // built around this class, stays small. See full-widget.ts.
  constructor(source: FullWidgetSource) {
    this.source = source
  }

  init(options: CaptureInitOptions): CaptureRuntimeController {
    const runtimeConfig: CaptureRuntimeConfig = {
      key: normalizeKey(options.key),
      host: normalizeHost(options.host),
      submitPath: normalizeSubmitPath(options.submitPath),
      zIndex: normalizeZIndex(options.zIndex),
    }

    this.runtimeConfig = runtimeConfig
    this.submitTransport = options.submitTransport
    this.initOptions = {
      ...options,
      host: runtimeConfig.host,
      key: runtimeConfig.key,
      submitPath: runtimeConfig.submitPath,
      zIndex: runtimeConfig.zIndex,
      submitTransport: this.submitTransport,
    }

    if (options.autoMount ?? true) {
      // Heard: only show the launcher on sites listed for this key (see site-check.ts).
      const showIfAllowed = () => {
        if (this.runtimeConfig !== runtimeConfig) return
        isSiteAllowed(runtimeConfig).then((allowed) => {
          if (allowed && this.runtimeConfig === runtimeConfig) {
            this.mount(options.mountTarget)
            warmRenderer(runtimeConfig)
          }
        })
      }
      if (this.source.whenReady) this.source.whenReady(showIfAllowed)
      else showIfAllowed()
    }

    return this
  }

  isInitialized(): boolean {
    return this.runtimeConfig !== null
  }

  getConfig(): CaptureRuntimeConfig | null {
    return this.runtimeConfig
  }

  mount(target?: HTMLElement): void {
    this.ensureBrowserContext()

    if (this.eagerRuntime) {
      this.eagerRuntime.mount(target)
      return
    }

    const mountTarget = target ?? document.body
    this.mountedTarget = mountTarget

    // The page opens the widget itself, so there is nothing to show until it does.
    if (this.mountedLauncher || this.initOptions?.hideLauncher) {
      return
    }

    const runtimeConfig = this.getRuntimeConfig()
    this.mountedLauncher = mountCaptureLauncher(mountTarget, {
      onOpen: () => {
        this.open()
      },
      onPrefetch: () => {
        warmRenderer(runtimeConfig)
        this.prefetchRuntime().catch(() => undefined)
      },
      onPress: () => {
        this.beginSpeculativeCapture(runtimeConfig)
      },
      zIndex: runtimeConfig.zIndex,
      color: getSiteColor(runtimeConfig),
    })
  }

  unmount(): void {
    this.mountedLauncher?.unmount()
    this.mountedLauncher = null
    this.mountedTarget = null
    this.eagerRuntime?.unmount()
  }

  open(): void {
    this.loadEagerRuntime(true).catch((error: unknown) => {
      console.warn("[heard] The feedback widget couldn't be opened.", error)
    })
  }

  // Heard: the launcher has been pressed, so a click is on its way. Copy the page and start the
  // render now (see speculative-capture.ts). The launcher itself must stay as it is until the
  // click lands, so the full runtime, which replaces it, is not created here.
  private beginSpeculativeCapture(config: CaptureRuntimeConfig): void {
    // Still downloading: the capture starts when the widget opens instead.
    const widget = this.source.peek()
    if (!widget) return
    if (this.eagerRuntime || this.speculation?.isUsable()) return
    this.discardSpeculation()
    try {
      this.speculation = new widget.SpeculativeCapture(config)
    } catch {
      return
    }
    const pressed = this.speculation
    widget.afterPressReleased(() => {
      if (this.speculation === pressed) this.discardSpeculation()
    })
  }

  private discardSpeculation(): void {
    this.speculation?.discard()
    this.speculation = null
  }

  close(): void {
    this.eagerRuntime?.close()
  }

  destroy(): void {
    this.lifecycleVersion += 1
    this.discardSpeculation()
    this.mountedLauncher?.unmount()
    this.mountedLauncher = null
    this.mountedTarget = null
    this.eagerRuntimePromise = null
    this.eagerRuntime?.destroy()
    this.eagerRuntime = null
    this.runtimeConfig = null
    this.initOptions = null
    this.submitTransport = undefined
  }

  async startRecording(): Promise<{ startedAt: number }> {
    const runtime = await this.loadEagerRuntime(false)
    return runtime.startRecording()
  }

  async stopRecording(): Promise<Blob | null> {
    if (this.eagerRuntime) {
      return this.eagerRuntime.stopRecording()
    }

    const runtime = await this.loadEagerRuntime(false)
    return runtime.stopRecording()
  }

  async takeScreenshot(): Promise<Blob | null> {
    const runtime = await this.loadEagerRuntime(false)
    return runtime.takeScreenshot()
  }

  async submit(draft: CaptureSubmissionDraft): Promise<CaptureSubmitResult> {
    const runtime = await this.loadEagerRuntime(false)
    return runtime.submit(draft)
  }

  reset(): void {
    this.eagerRuntime?.reset()
  }

  private async prefetchRuntime(): Promise<void> {
    const widget = await this.source.load()
    widget.prefetchCaptureCode()
  }

  private async loadEagerRuntime(
    openAfterLoad: boolean
  ): Promise<CaptureSdkRuntime> {
    const runtime = await this.getOrCreateEagerRuntime()
    const speculation = this.speculation
    this.speculation = null
    if (openAfterLoad) {
      if (speculation) runtime.adoptSpeculativeCapture(speculation)
      runtime.open()
    } else {
      speculation?.discard()
    }

    return runtime
  }

  private getOrCreateEagerRuntime(): Promise<CaptureSdkRuntime> {
    if (this.eagerRuntime) {
      return Promise.resolve(this.eagerRuntime)
    }

    if (this.eagerRuntimePromise) {
      return this.eagerRuntimePromise
    }

    const initOptions = this.getInitOptions()
    const lifecycleVersion = this.lifecycleVersion
    this.mountedLauncher?.setLoading(true)

    let loadFailed = false
    const runtimePromise = this.source
      .load()
      .catch((error: unknown) => {
        loadFailed = true
        throw error
      })
      .then(({ CaptureSdkRuntime, primeSiteCheck }) => {
        if (lifecycleVersion !== this.lifecycleVersion) {
          throw new Error("Capture SDK runtime load was cancelled.")
        }

        const runtimeConfig = this.getRuntimeConfig()
        const siteCheck = getSiteCheck(runtimeConfig)
        if (siteCheck) primeSiteCheck(runtimeConfig, siteCheck)
        const runtime = new CaptureSdkRuntime()
        runtime.init({
          ...initOptions,
          autoMount: true,
          mountTarget: this.mountedTarget ?? initOptions.mountTarget,
        })
        this.eagerRuntime = runtime
        this.mountedLauncher?.unmount()
        this.mountedLauncher = null
        return runtime
      })
      .finally(() => {
        if (this.eagerRuntimePromise === runtimePromise) {
          this.eagerRuntimePromise = null
        }

        if (lifecycleVersion !== this.lifecycleVersion) return
        this.mountedLauncher?.setLoading(false)
        if (loadFailed) this.mountedLauncher?.setFailed()
      })

    this.eagerRuntimePromise = runtimePromise
    return runtimePromise
  }

  private getInitOptions(): CaptureInitOptions {
    if (!this.initOptions) {
      throw new Error(
        "Capture SDK is not initialized. Call capture.init({ key }) first."
      )
    }

    return this.initOptions
  }

  private getRuntimeConfig(): CaptureRuntimeConfig {
    if (!this.runtimeConfig) {
      throw new Error(
        "Capture SDK is not initialized. Call capture.init({ key }) first."
      )
    }

    return this.runtimeConfig
  }

  private ensureBrowserContext(): void {
    if (typeof window === "undefined" || typeof document === "undefined") {
      throw new Error("Capture SDK can only run in a browser environment.")
    }
  }
}
