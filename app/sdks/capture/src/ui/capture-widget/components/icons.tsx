function SvgIcon(props: React.SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="1em"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      viewBox="0 0 24 24"
      width="1em"
      {...props}
    />
  )
}

export function PaperclipIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="m21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" />
    </SvgIcon>
  )
}

export function CloseSmallIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </SvgIcon>
  )
}

export function DrawIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
      <path d="m13.5 6.5 4 4" />
    </SvgIcon>
  )
}

export function HighlightIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M6 16.5 14.5 8a2.1 2.1 0 1 1 3 3L9 19.5H6v-3Z" />
      <path d="M4 20h16" />
    </SvgIcon>
  )
}

export function RectangleIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <rect height="12" rx="2" width="16" x="4" y="6" />
    </SvgIcon>
  )
}

export function ArrowIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M5 19 19 5" />
      <path d="M9 5h10v10" />
    </SvgIcon>
  )
}

export function UndoIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="m10 8-5 4 5 4" />
      <path d="M6 12h8a4 4 0 1 1 0 8h-1" />
    </SvgIcon>
  )
}

export function RedoIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="m14 8 5 4-5 4" />
      <path d="M18 12h-8a4 4 0 1 0 0 8h1" />
    </SvgIcon>
  )
}

export function ResetIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M12 5a7 7 0 1 1-6.2 3.8" />
      <path d="M4 4v5h5" />
    </SvgIcon>
  )
}

export function CopyIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <rect height="12" rx="2" width="10" x="9" y="9" />
      <path d="M7 15H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" />
    </SvgIcon>
  )
}

export function CheckIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="m5 12 4.2 4.2L19 6.5" />
    </SvgIcon>
  )
}

export function ExternalLinkIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <SvgIcon {...props}>
      <path d="M14 5h5v5" />
      <path d="M10 14 19 5" />
      <path d="M19 13v4a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
    </SvgIcon>
  )
}

export function CloseIcon(
  props: React.SVGProps<SVGSVGElement>
): React.JSX.Element {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="2"
      viewBox="0 0 24 24"
      {...props}
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  )
}
