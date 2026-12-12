import { BANDS, FEATURE_KEYS, type FeatureKey } from '@oasis/shared';
import type { AgentOutput, Claim } from './schemas.js';

/**
 * Grounding validator (CLAUDE.md section 9, non-negotiable 4). Every number an agent writes must
 * match a value in the evidence it cites: within 1%, or equal at 2 significant figures, with
 * formatting like `$1.2k`, `12%`, `1,234` allowed. Dates must appear in cited evidence. Pure.
 */

export interface EvidenceItem {
  id: string;
  field: string;
  value: number | string | null;
  as_of: number | null;
}

export interface ExtractedNumber {
  raw: string;
  value: number;
}

const SCALE: Record<string, number> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  million: 1e6,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
};

const ID_TOKEN = /\b(?:e\d+|def_[a-z0-9_]+)\b/gi;
const SNAKE_IDENT = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/gi;
const BASE58_ADDR = /\b[1-9A-HJ-NP-Za-km-z]{20,}\b/g;
const DATE_TOKEN = /\b\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?\b|\b\d{1,2}:\d{2}(?::\d{2})?\b/g;
const NUMBER =
  /(?<![\w.])([-+−]?)\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:\s?(thousand|million|billion|bn|k|m|b)(?![a-z]))?\s?(%)?/gi;

/** Remove tokens that contain digits but are not quantities: evidence ids, field names, addresses. */
function stripNonQuantities(text: string): string {
  return text.replace(ID_TOKEN, ' ').replace(SNAKE_IDENT, ' ').replace(BASE58_ADDR, ' ');
}

export function extractDates(text: string): string[] {
  return stripNonQuantities(text).match(DATE_TOKEN) ?? [];
}

export function extractNumbers(text: string): ExtractedNumber[] {
  const cleaned = stripNonQuantities(text).replace(DATE_TOKEN, ' ');
  const out: ExtractedNumber[] = [];
  for (const m of cleaned.matchAll(NUMBER)) {
    const sign = m[1] === '-' || m[1] === '−' ? -1 : 1;
    const base = Number((m[2] ?? '').replace(/,/g, ''));
    if (!Number.isFinite(base)) continue;
    const scale = m[3] ? (SCALE[m[3].toLowerCase()] ?? 1) : 1;
    out.push({ raw: m[0].trim(), value: sign * base * scale });
  }
  return out;
}

function roundSig(x: number, sig: number): number {
  if (x === 0) return 0;
  const d = Math.ceil(Math.log10(Math.abs(x)));
  const p = sig - d;
  const f = 10 ** p;
  return Math.round(x * f) / f;
}

/**
 * True if `written` is an acceptable rendering of evidence value `v`. Signs are compared by
 * magnitude so "down 52%" can render -52.
 */
export function numberMatches(written: number, v: number): boolean {
  const a = Math.abs(written);
  const b = Math.abs(v);
  if (b === 0) return a === 0;
  if (Math.abs(a - b) / b <= 0.01) return true;
  const r = roundSig(b, 2);
  return Math.abs(a - r) <= Math.abs(r) * 1e-9;
}

/** Numbers an evidence item can ground: its numeric value, or numbers inside a string value. */
/**
 * Band edges of a feature, e.g. 6 and 24 for pool_age_hours. Citing a feature's value also lets a
 * claim quote the edges of its fixed bands ("under 6 h"): they are definitions, not data.
 */
function bandEdges(field: string): number[] {
  if (!(FEATURE_KEYS as readonly string[]).includes(field)) return [];
  return BANDS[field as FeatureKey].flatMap((b) =>
    [b.min, b.max].filter((x): x is number => x !== null),
  );
}

export function evidenceNumbers(item: EvidenceItem): number[] {
  if (typeof item.value === 'number') return [item.value, ...bandEdges(item.field)];
  if (typeof item.value === 'string') {
    const nums = extractNumbers(item.value.replace(DATE_TOKEN, ' ')).map((n) => n.value);
    return nums;
  }
  return [];
}

function evidenceDateStrings(item: EvidenceItem): string[] {
  const out: string[] = [];
  if (typeof item.value === 'string') out.push(item.value);
  if (item.as_of !== null) out.push(new Date(item.as_of * 1000).toISOString());
  return out;
}

/**
 * Words Oasis never uses about its own output (CLAUDE.md section 2, rule 9). The prompts forbid them;
 * this enforces it: a claim that uses one fails like an ungrounded number (retry, then dropped).
 */
export const BANNED_WORDS =
  /\b(guarantee[ds]?|predict(?:s|ed|ion|ions|able)?|edge|advice|advise[ds]?|recommend(?:s|ed|ation|ations)?)\b/i;

/**
 * Words that describe a strong price move. Numbers alone are not enough: "the token surged" next to a
 * cited +0.3% return is still a false claim. A claim that uses one must cite a price return
 * (`ret_*` evidence, in percent) that moved at least MOVE_WORD_MIN_PCT in that direction.
 */
export const UP_MOVE_WORDS =
  /\b(surg(?:e|es|ed|ing)|soar(?:s|ed|ing)?|spik(?:e|es|ed|ing)|pump(?:s|ed|ing)?|skyrocket(?:s|ed|ing)?|rall(?:y|ies|ied|ying)|moon(?:s|ed|ing)?|explod(?:e|es|ed|ing)|rocket(?:s|ed|ing)?)\b/i;
export const DOWN_MOVE_WORDS =
  /\b(crash(?:es|ed|ing)?|plung(?:e|es|ed|ing)|dump(?:s|ed|ing)?|collaps(?:e|es|ed|ing)|tank(?:s|ed|ing)?|plummet(?:s|ed|ing)?|nosediv(?:e|es|ed|ing))\b/i;
/** Same as the 10% edge of the fixed `ret_1h_prior` bands. */
export const MOVE_WORD_MIN_PCT = 10;

function moveWordErrors(text: string, cited: EvidenceItem[], label: string): string[] {
  const returns = cited
    .filter((c) => c.field.startsWith('ret_') && typeof c.value === 'number')
    .map((c) => c.value as number);
  const errors: string[] = [];
  const check = (re: RegExp, ok: (r: number) => boolean, dir: string) => {
    const m = re.exec(text);
    if (!m) return;
    if (!returns.length)
      errors.push(
        `${label}: "${m[0]}" describes a price move but cites no price return; cite one or describe it with its number`,
      );
    else if (!returns.some(ok))
      errors.push(
        `${label}: "${m[0]}" needs a cited return ${dir} ${MOVE_WORD_MIN_PCT}%; the cited returns are ${returns.map((r) => `${r.toFixed(2)}%`).join(', ')}`,
      );
  };
  check(UP_MOVE_WORDS, (r) => r >= MOVE_WORD_MIN_PCT, 'of at least +');
  check(DOWN_MOVE_WORDS, (r) => r <= -MOVE_WORD_MIN_PCT, 'of at most -');
  return errors;
}

/** Errors for one piece of text against the evidence ids it may draw on. */
export function checkText(
  text: string,
  ids: string[],
  evidence: Map<string, EvidenceItem>,
  label: string,
): string[] {
  const errors: string[] = [];
  const banned = BANNED_WORDS.exec(text);
  if (banned) errors.push(`${label}: do not use the word "${banned[0]}"`);
  const cited: EvidenceItem[] = [];
  for (const id of ids) {
    const item = evidence.get(id);
    if (item) cited.push(item);
    else errors.push(`${label}: unknown evidence id ${id}`);
  }
  errors.push(...moveWordErrors(text, cited, label));
  const allowed = cited.flatMap(evidenceNumbers);
  for (const n of extractNumbers(text)) {
    if (!allowed.some((v) => numberMatches(n.value, v))) {
      errors.push(
        cited.length
          ? `${label}: "${n.raw}" does not match any cited evidence value (${ids.join(', ')})`
          : `${label}: "${n.raw}" has no cited evidence`,
      );
    }
  }
  const dates = cited.flatMap(evidenceDateStrings);
  for (const d of extractDates(text)) {
    if (!dates.some((s) => s.includes(d)))
      errors.push(`${label}: date/time "${d}" not in cited evidence`);
  }
  return errors;
}

export interface FieldCheck {
  /** Name used in error messages and when blanking a failed field. */
  name: string;
  text: string;
  ids: string[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  failedClaims: number[];
  failedFields: string[];
}

/**
 * Validate claims (each against its own evidence_ids) and extra text fields (stance, invalidation,
 * reason) against the ids given for them.
 */
export function validateOutput(
  out: Pick<AgentOutput, 'claims'>,
  evidence: Map<string, EvidenceItem>,
  fields: FieldCheck[] = [],
): ValidationResult {
  const errors: string[] = [];
  const failedClaims: number[] = [];
  const failedFields: string[] = [];
  out.claims.forEach((c: Claim, i) => {
    const errs = checkText(c.text, c.evidence_ids, evidence, `claim ${i + 1}`);
    if (errs.length) {
      failedClaims.push(i);
      errors.push(...errs);
    }
  });
  for (const f of fields) {
    const errs = checkText(f.text, f.ids, evidence, f.name);
    if (errs.length) {
      failedFields.push(f.name);
      errors.push(...errs);
    }
  }
  return { ok: errors.length === 0, errors, failedClaims, failedFields };
}

export interface Grounded<T> {
  output: T;
  partially_grounded: boolean;
  attempts: number;
  dropped_claims: Claim[];
  blanked_fields: string[];
  errors: string[];
}

/**
 * Call the agent, validate, retry once with the errors appended, then drop failing claims and
 * blank failing text fields, marking the result partially grounded.
 */
export async function runGrounded<T extends Pick<AgentOutput, 'claims'>>(
  call: (feedback: string | null) => Promise<T>,
  validate: (out: T) => ValidationResult,
  blank: (out: T, field: string) => T,
): Promise<Grounded<T>> {
  let out = await call(null);
  let res = validate(out);
  if (res.ok)
    return {
      output: out,
      partially_grounded: false,
      attempts: 1,
      dropped_claims: [],
      blanked_fields: [],
      errors: [],
    };

  out = await call(
    `Your previous answer failed the evidence check:\n- ${res.errors.join('\n- ')}\n` +
      'Rewrite it. Every number must equal a value in an evidence item you cite in that claim. Remove any number you cannot cite.',
  );
  res = validate(out);
  if (res.ok)
    return {
      output: out,
      partially_grounded: false,
      attempts: 2,
      dropped_claims: [],
      blanked_fields: [],
      errors: [],
    };

  const dropped = out.claims.filter((_, i) => res.failedClaims.includes(i));
  let cleaned = { ...out, claims: out.claims.filter((_, i) => !res.failedClaims.includes(i)) } as T;
  for (const f of res.failedFields) cleaned = blank(cleaned, f);
  return {
    output: cleaned,
    partially_grounded: true,
    attempts: 2,
    dropped_claims: dropped,
    blanked_fields: res.failedFields,
    errors: res.errors,
  };
}
