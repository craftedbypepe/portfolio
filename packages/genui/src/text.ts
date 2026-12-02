// Safe strings: model text is data, never markup. No tags, script URLs or control characters.
import { z } from 'zod';
import { LIMITS } from './limits.js';

const TAG = /<\s*\/?\s*[a-z!][^>]*>/i;
const SCRIPT_URL = /javascript:|vbscript:|data:text\/html/i;
// eslint-disable-next-line no-control-regex -- the point is to reject control characters
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const safeText = (max: number = LIMITS.maxText) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !TAG.test(s), 'html_tag_not_allowed')
    .refine((s) => !SCRIPT_URL.test(s), 'script_url_in_text')
    .refine((s) => !CONTROL.test(s), 'control_chars');

export const SafeText = safeText();
export const Label = safeText(LIMITS.maxLabel);

/** Node, action and item ids: short, lowercase, stable across revisions. */
export const Id = z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/);
export const ItemId = z.string().min(1).max(64);
/** A reference to `spec.sources[].id`. Resolution is a semantic check. */
export const SourceRef = z.string().regex(/^src_[a-z0-9_]{1,40}$/);
