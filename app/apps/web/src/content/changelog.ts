// Heard's changelog, shown at /changelog (public, no sign-in) and linked from the dashboard
// sidebar and from client links.
//
// Add an entry with every change people will notice, in the same pull request. Newest first.
// Write for clients: what changed for them, in plain words. No hosting, cost or incident detail.
// Versions: minor (1.x.0) for new features, patch (1.x.y) for fixes only, major for anything
// that changes how clients or the team work (for example a new install snippet).

export type ChangeKind = "added" | "improved" | "fixed"

export interface ChangelogRelease {
  version: string
  // YYYY-MM-DD, the day it went live.
  date: string
  title: string
  summary?: string
  changes: Array<{ kind: ChangeKind; text: string }>
}

export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = {
  added: "New",
  improved: "Improved",
  fixed: "Fixed",
}

export const changelog: ChangelogRelease[] = [
  {
    version: "1.6.1",
    date: "2026-12-03",
    title: "Better on phones",
    changes: [
      {
        kind: "fixed",
        text: "On phones, the whole screenshot is shown so you can mark up any part of it, with the form below it.",
      },
      {
        kind: "improved",
        text: "Phones and tablets can't record the screen, so the widget now offers a screenshot there instead of a recording button that didn't work.",
      },
      {
        kind: "fixed",
        text: "Long file names are shortened with an ellipsis instead of stretching the form or the page.",
      },
      {
        kind: "fixed",
        text: "Reports sent with attachments keep their activity log (steps, console and network).",
      },
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-03",
    title: "Attachments, clickable links and a changelog",
    changes: [
      {
        kind: "added",
        text: "Attach images or PDFs to a ticket when you send it, and to any comment on your feedback link. Up to 5 files, 10 MB each.",
      },
      {
        kind: "added",
        text: "This changelog, so you can see what's changed in Heard and when.",
      },
      {
        kind: "improved",
        text: "The Report issue tab now sits on the right edge of every Heard page, the ticket view included, so you can report a problem without leaving it.",
      },
      {
        kind: "fixed",
        text: "Links in comments, descriptions and page addresses are clickable and open in a new tab.",
      },
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-01",
    title: "Nothing gets lost",
    changes: [
      {
        kind: "improved",
        text: "If a report can't be sent straight away, the widget keeps trying for a few minutes, and what you typed is kept if you close the page.",
      },
      {
        kind: "improved",
        text: "Tickets, comments and projects are archived instead of deleted, so the full record is always kept.",
      },
      {
        kind: "improved",
        text: "Heard recovers by itself if it stops responding.",
      },
    ],
  },
  {
    version: "1.4.0",
    date: "2026-11-29",
    title: "Lighter on your site",
    changes: [
      {
        kind: "improved",
        text: "The widget adds a 4 KB script to your site and loads the rest only when someone opens it, so it doesn't slow your pages down.",
      },
      {
        kind: "fixed",
        text: "Some email addresses the form accepted were refused when sending.",
      },
      {
        kind: "fixed",
        text: "A report now says so when its screenshot markup couldn't be saved, instead of failing quietly.",
      },
    ],
  },
  {
    version: "1.3.0",
    date: "2026-11-27",
    title: "Easier to work through tickets",
    changes: [
      {
        kind: "added",
        text: "Previous and next arrows on a ticket, on the dashboard and on your feedback link.",
      },
      {
        kind: "added",
        text: "Report a bug or suggest an improvement to Heard from Heard itself.",
      },
      {
        kind: "improved",
        text: "Your feedback link shows the tickets you left, not the team's internal ones.",
      },
      {
        kind: "improved",
        text: "Calmer ticket cards, closed tickets hidden by default, sort by status, and Yes Chef's fonts.",
      },
      {
        kind: "fixed",
        text: "Dropdown menus were cut off, and the report button didn't open on feedback links.",
      },
    ],
  },
  {
    version: "1.2.0",
    date: "2026-11-24",
    title: "Categories and filters",
    changes: [
      {
        kind: "added",
        text: "Ticket categories (Copy, Functionality, Visual Assets, Design Mismatch and more), shown on your feedback link too.",
      },
      {
        kind: "added",
        text: "Undo and redo while marking up a screenshot (Cmd+Z, Shift+Cmd+Z).",
      },
      {
        kind: "improved",
        text: "A bigger screenshot editor, coloured priorities, and filters by browser, device and person.",
      },
      {
        kind: "improved",
        text: "Sending a report is faster.",
      },
    ],
  },
  {
    version: "1.1.0",
    date: "2026-11-19",
    title: "Instant screenshots",
    changes: [
      {
        kind: "added",
        text: "An arrow tool for pointing at things on a screenshot.",
      },
      {
        kind: "improved",
        text: "The screenshot appears straight away when you open the widget, with progress shown while it renders.",
      },
      {
        kind: "improved",
        text: "Every report has a title and a priority, so nothing arrives without context.",
      },
    ],
  },
  {
    version: "1.0.0",
    date: "2026-11-18",
    title: "Heard is live",
    summary:
      "Yes Chef's feedback tool for website projects: point at the problem, and the team sees exactly what you saw.",
    changes: [
      {
        kind: "added",
        text: "A Report issue tab on your site, in your project's colour, that captures a screenshot or screen recording of the page.",
      },
      {
        kind: "added",
        text: "A private feedback link for each project, where you can follow every ticket's status and talk it through with the team.",
      },
      {
        kind: "added",
        text: "Your name and email are remembered in your browser, so the team knows who to follow up with.",
      },
    ],
  },
]

export const latestRelease = changelog[0]
