import { z } from "zod"

// As forgiving as the widget's form, minus characters that mean something in the dashboard's
// mailto: link (a "?" or "%" could add recipients).
const REPORTER_EMAIL_PATTERN = /^[^\s@?%<>"]+@[^\s@?%<>"]+\.[^\s@?%<>"]+$/

// Never worth losing a report over: an address that doesn't fit is left out. (The widget remembers
// it, so refusing would fail every report that person ever sends.)
export const reporterEmailSchema = z
  .string()
  .trim()
  .max(200)
  .regex(REPORTER_EMAIL_PATTERN)
  .optional()
  .catch(undefined)
