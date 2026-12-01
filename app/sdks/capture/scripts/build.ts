import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { watch } from "node:fs"
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises"
import { extname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import tailwind from "@tailwindcss/postcss"
import postcss from "postcss"

const CAPTURE_WIDGET_CSS_PLACEHOLDER = "__CRIKKET_CAPTURE_WIDGET_CSS__"
const CAPTURE_LAUNCHER_CSS_PLACEHOLDER = "__CRIKKET_CAPTURE_LAUNCHER_CSS__"
// The script-tag build is two files: dist/widget.js, which every visitor downloads, and
// dist/widget/app.<hash>.js, which only people who use the widget do.
const WIDGET_APP_FILE_PLACEHOLDER = "__HEARD_WIDGET_APP_FILE__"
const MAX_LOADER_GZIP_BYTES = 6 * 1024
const USE_CLIENT_DIRECTIVE_PATTERN =
  /(^|\n)[\t ]*(["'])use client\2;?[\t ]*(?=\n|$)/g
const RELATIVE_DECLARATION_FROM_PATTERN = /(from\s+["'])(\.\.?\/[^"']+?)(["'])/g
const RELATIVE_DECLARATION_IMPORT_PATTERN =
  /(import\(["'])(\.\.?\/[^"']+?)(["']\))/g
const DUPLICATE_INDEX_EXPORT_PATTERN =
  /\nexport \{ init, mount, unmount, open, close, destroy, startRecording, stopRecording, takeScreenshot, submit, reset, isInitialized, getConfig \};\n/g
const NON_ASCII_PATTERN = /[\u0080-\uffff]/g
const FILEPATH_SEGMENT_SEPARATOR_PATTERN = /[\\/]/

const esmBuildEntrypoints = [
  "./src/index.ts",
  "./src/browser.ts",
  "./src/plugin.tsx",
] as const
const esmBuildExternalPackages = [
  "react",
  "react/jsx-dev-runtime",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/client",
] as const
const WATCH_DEBOUNCE_MS = 120
const WATCH_SUPPRESSION_MS = 500
const GENERATED_WATCH_IGNORE_FILENAMES = new Set([
  "capture.global.js",
  "capture.global.js.map",
  "widget.js",
  "widget.js.map",
  "widget-app.js",
  "widget-app.js.map",
])
const shouldWatch = process.argv.includes("--watch")

async function main(): Promise<void> {
  process.chdir(fileURLToPath(new URL("../", import.meta.url)))

  if (shouldWatch) {
    await buildOnce({
      emitDeclarations: false,
    })
    await watchForChanges()
    return
  }

  await buildOnce({
    emitDeclarations: true,
  })
}

async function buildOnce(input: { emitDeclarations: boolean }): Promise<void> {
  await rm("./dist", {
    force: true,
    recursive: true,
  })
  await mkdir("./dist", {
    recursive: true,
  })
  for (const filename of GENERATED_WATCH_IGNORE_FILENAMES) {
    await rm(`./src/${filename}`, { force: true })
  }

  const [widgetCss, launcherCss] = await Promise.all([
    buildPostcssAsset("./src/ui/widget.css", "./dist/capture.css"),
    buildRawCssAsset("./src/ui/launcher.css", "./dist/launcher.css"),
  ])
  const esmBuildExitCode = await runCommand([
    "bun",
    "build",
    "--production",
    ...esmBuildEntrypoints,
    "--target=browser",
    "--format=esm",
    "--splitting",
    "--packages=bundle",
    "--outdir=./dist",
    ...esmBuildExternalPackages.map((value) => `--external=${value}`),
  ])
  if (esmBuildExitCode !== 0) {
    throw new Error("Failed to build ESM capture SDK bundles.")
  }

  await buildScriptBundle("./src/global.ts", "capture.global.js")
  await buildScriptBundle("./src/loader.ts", "widget.js")
  await buildScriptBundle("./src/widget-app.ts", "widget-app.js")

  await sanitizeDistJavaScript({
    launcherCss,
    widgetCss,
  })

  await finishWidgetBundles()

  if (input.emitDeclarations) {
    const exitCode = await runCommand([
      "bun",
      "x",
      "tsc",
      "--emitDeclarationOnly",
      "-p",
      "tsconfig.json",
    ])
    if (exitCode !== 0) {
      throw new Error("Type declaration build failed.")
    }

    await sanitizeDistDeclarations()
  }

  await writeReactEntry()
}

async function watchForChanges(): Promise<void> {
  console.log("[capture] watching for changes")

  let buildQueued = false
  let buildRunning = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let suppressWatchEventsUntil = 0

  const triggerBuild = () => {
    if (buildRunning) {
      buildQueued = true
      return
    }

    buildRunning = true
    buildQueued = false
    suppressWatchEventsUntil = Date.now() + WATCH_SUPPRESSION_MS

    buildOnce({
      emitDeclarations: false,
    })
      .then(() => {
        console.log(`[capture] rebuilt at ${new Date().toLocaleTimeString()}`)
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Unknown build error"
        console.error(`[capture] rebuild failed: ${message}`)
      })
      .finally(() => {
        buildRunning = false
        suppressWatchEventsUntil = Date.now() + WATCH_SUPPRESSION_MS
        if (buildQueued) {
          triggerBuild()
        }
      })
  }

  const watcher = watch(
    "./src",
    { recursive: true },
    (_eventType, filename) => {
      if (
        Date.now() < suppressWatchEventsUntil ||
        shouldIgnoreWatchEvent(filename)
      ) {
        return
      }

      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }

      debounceTimer = setTimeout(() => {
        triggerBuild()
      }, WATCH_DEBOUNCE_MS)
    }
  )

  await new Promise<void>((resolve) => {
    const stopWatching = () => {
      watcher.close()
      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
      resolve()
    }

    process.once("SIGINT", stopWatching)
    process.once("SIGTERM", stopWatching)
  })
}

function shouldIgnoreWatchEvent(filename: string | Buffer | null): boolean {
  if (!filename) {
    return false
  }

  const normalizedFilename = filename.toString()
  if (normalizedFilename.length === 0) {
    return false
  }

  const segments = normalizedFilename.split(FILEPATH_SEGMENT_SEPARATOR_PATTERN)
  const basename = segments.at(-1)
  return basename ? GENERATED_WATCH_IGNORE_FILENAMES.has(basename) : false
}

async function buildPostcssAsset(
  inputPath: string,
  outputPath: string
): Promise<string> {
  const cssSourcePath = resolve(inputPath)
  const cssInput = await readFile(cssSourcePath, "utf8")
  const result = await postcss([tailwind()]).process(cssInput, {
    from: cssSourcePath,
    to: resolve(outputPath),
  })

  await mkdir("./dist", {
    recursive: true,
  })
  await writeFile(outputPath, result.css)
  return result.css
}

async function buildRawCssAsset(
  inputPath: string,
  outputPath: string
): Promise<string> {
  const css = await readFile(resolve(inputPath), "utf8")
  await mkdir("./dist", {
    recursive: true,
  })
  await writeFile(outputPath, css)
  return css
}

async function sanitizeDistJavaScript(input: {
  launcherCss: string
  widgetCss: string
}): Promise<void> {
  for (const filePath of await findJavaScriptFiles("./dist")) {
    const bundle = await readFile(filePath, "utf8")
    const updatedBundle = stripUseClientDirectives(
      bundle
        .replaceAll(
          JSON.stringify(CAPTURE_WIDGET_CSS_PLACEHOLDER),
          JSON.stringify(input.widgetCss)
        )
        .replaceAll(
          JSON.stringify(CAPTURE_LAUNCHER_CSS_PLACEHOLDER),
          JSON.stringify(input.launcherCss)
        )
    )

    await writeFile(filePath, stripDuplicateIndexExports(updatedBundle))
  }
}

async function writeReactEntry(): Promise<void> {
  await writeFile(
    "./dist/react.js",
    'export { CapturePlugin } from "./plugin.js"\n'
  )
}

async function sanitizeDistDeclarations(): Promise<void> {
  for (const filePath of await findFilesByExtension("./dist", ".d.ts")) {
    const declaration = await readFile(filePath, "utf8")
    const updatedDeclaration = declaration
      .replaceAll(
        RELATIVE_DECLARATION_FROM_PATTERN,
        (_match, prefix: string, specifier: string, suffix: string) => {
          return `${prefix}${addJavaScriptExtension(specifier)}${suffix}`
        }
      )
      .replaceAll(
        RELATIVE_DECLARATION_IMPORT_PATTERN,
        (_match, prefix: string, specifier: string, suffix: string) => {
          return `${prefix}${addJavaScriptExtension(specifier)}${suffix}`
        }
      )

    await writeFile(filePath, updatedDeclaration)
  }
}

function addJavaScriptExtension(specifier: string): string {
  return extname(specifier).length > 0 ? specifier : `${specifier}.js`
}

function stripUseClientDirectives(source: string): string {
  return source.replaceAll(USE_CLIENT_DIRECTIVE_PATTERN, "$1")
}

function stripDuplicateIndexExports(source: string): string {
  return source.replaceAll(DUPLICATE_INDEX_EXPORT_PATTERN, "\n")
}

function findJavaScriptFiles(directory: string): Promise<string[]> {
  return findFilesByExtension(directory, ".js")
}

async function findFilesByExtension(
  directory: string,
  extension: string
): Promise<string[]> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })

  const output: string[] = []
  for (const entry of entries) {
    if (!entry.isFile()) {
      continue
    }

    const filePath = resolve(entry.parentPath, entry.name)
    if (!filePath.endsWith(extension)) {
      continue
    }

    output.push(filePath)
  }

  return output
}

async function buildScriptBundle(
  entrypoint: string,
  filename: string
): Promise<void> {
  const exitCode = await runCommand([
    "bun",
    "build",
    "--production",
    entrypoint,
    "--target=browser",
    "--format=iife",
    "--packages=bundle",
    `--outfile=./dist/${filename}`,
  ])
  if (exitCode !== 0) {
    throw new Error(`Failed to build ${filename}.`)
  }

  for (const output of [filename, `${filename}.map`]) {
    if (await pathExists(`./src/${output}`)) {
      await rename(`./src/${output}`, `./dist/${output}`)
    }
  }
}

// Names the on-demand bundle after its contents (so it can be cached forever), tells the loader
// that name, and makes sure the loader is still small. Runs once the CSS is in both.
async function finishWidgetBundles(): Promise<void> {
  const app = escapeNonAscii(await readFile("./dist/widget-app.js", "utf8"))
  const hash = createHash("sha256").update(app).digest("hex").slice(0, 12)
  const appFile = `app.${hash}.js`

  await mkdir("./dist/widget", { recursive: true })
  await writeFile(`./dist/widget/${appFile}`, app)
  // For loaders from before the latest deploy (see src/runtime/script-widget.ts).
  await writeFile("./dist/widget/app.js", app)
  await rm("./dist/widget-app.js")

  const loader = await readFile("./dist/widget.js", "utf8")
  const placeholder = JSON.stringify(WIDGET_APP_FILE_PLACEHOLDER)
  if (!loader.includes(placeholder)) {
    throw new Error("The widget loader has no app file name to fill in.")
  }
  const finished = escapeNonAscii(
    loader.replaceAll(placeholder, JSON.stringify(appFile))
  )
  await writeFile("./dist/widget.js", finished)

  const size = gzipSync(finished).length
  if (size > MAX_LOADER_GZIP_BYTES) {
    throw new Error(
      `widget.js is ${size} bytes gzipped, over its ${MAX_LOADER_GZIP_BYTES} byte limit. ` +
        "Every visitor downloads it: check what src/loader.ts pulls in."
    )
  }
  console.log(`widget.js: ${finished.length} bytes, ${size} gzipped`)
}

// A script without a charset is read in the charset of the page it is on, which is the client's
// business. In plain ASCII it means the same in all of them.
function escapeNonAscii(source: string): string {
  return source.replace(
    NON_ASCII_PATTERN,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`
  )
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await readFile(filePath)
    return true
  } catch {
    return false
  }
}

function runCommand(args: string[]): Promise<number> {
  const [command, ...commandArgs] = args
  if (!command) {
    return Promise.reject(new Error("No command provided to runCommand."))
  }

  return new Promise((resolve, reject) => {
    const child: import("node:child_process").ChildProcess = spawn(
      command,
      commandArgs,
      {
        shell: false,
        stdio: "inherit",
      }
    )

    child.on("error", reject)
    child.on("exit", (code: number | null) => {
      resolve(code ?? 1)
    })
  })
}

await main()
