import { resolveProposalPdfPublicUrl } from './outreachEmail'
import { supabaseInvokeHeaders } from '../pages/dashboard/supabaseInvoke'

const MIN_WORDS = 5
const MAX_EXTRACT_CHARS = 50_000

function wordCount(text) {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/**
 * Server check — ScreenComply / Fakespot via check-ai-text edge function.
 * Callers need bills permission (or all exec permissions). Falls back in runAiTextCheck.
 * @param {string} text
 * @param {string} accessToken
 */
export async function invokeCheckAiText(text, accessToken) {
  const trimmed = (text || '').trim()
  if (!trimmed) {
    throw new Error('No text to analyze.')
  }

  const base = import.meta.env.VITE_SUPABASE_URL
  const resp = await fetch(`${base}/functions/v1/check-ai-text`, {
    method: 'POST',
    headers: supabaseInvokeHeaders(accessToken),
    body: JSON.stringify({ text: trimmed }),
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : data.details || 'AI check failed')
  }
  return data
}

/**
 * ScreenComply (TMR ensemble) via check-ai-text edge function, then local TMR if unavailable.
 * @param {string} text
 * @param {string} accessToken
 */
export async function runAiTextCheck(text, accessToken) {
  const trimmed = (text || '').trim()
  if (!trimmed) {
    throw new Error('No text to analyze.')
  }

  const words = wordCount(trimmed)
  if (words < MIN_WORDS) {
    throw new Error(
      `Text is too short for AI detection (${words} words; need at least ${MIN_WORDS}).`,
    )
  }

  try {
    return await invokeCheckAiText(trimmed, accessToken)
  } catch (serverErr) {
    console.warn('Server AI check failed, trying local TMR:', serverErr)
    const { detectAiTextLocally } = await import('./localAiTextDetector')
    return detectAiTextLocally(trimmed)
  }
}

/**
 * Extract PDF text and run AI check.
 * @param {string} pdfUrl
 * @param {string} accessToken
 */
export async function checkAiFromPdfUrl(pdfUrl, accessToken) {
  let text
  try {
    const { extractFullPdfText } = await import('./pdfExtractText')
    text = await extractFullPdfText(pdfUrl)
  } catch {
    throw new Error('Could not read PDF. The file may be unavailable or blocked by CORS.')
  }

  const trimmed = (text || '').trim()
  if (!trimmed) {
    throw new Error('PDF has no extractable text (likely a scanned/image-only document).')
  }

  const words = wordCount(trimmed)
  if (words < MIN_WORDS) {
    throw new Error(
      `Extracted text is too short for AI detection (${words} words; need at least ${MIN_WORDS}).`,
    )
  }

  const payload =
    trimmed.length > MAX_EXTRACT_CHARS ? trimmed.slice(0, MAX_EXTRACT_CHARS) : trimmed
  return runAiTextCheck(payload, accessToken)
}

/**
 * Resolve bill proposal PDF in storage and run AI check.
 * @param {object} bill
 * @param {string} accessToken
 * @param {(bill: object) => string | null | undefined} [getPdfUrl]
 */
export async function checkAiFromBill(bill, accessToken, getPdfUrl) {
  let url = bill?.proposal_pdf_url || bill?.pdfUrl || (getPdfUrl ? getPdfUrl(bill) : null)
  if (!url) {
    url = await resolveProposalPdfPublicUrl(bill)
  }
  if (!url) {
    throw new Error('No proposal PDF found in storage.')
  }
  return checkAiFromPdfUrl(url, accessToken)
}

/**
 * @param {object} assignment
 * @returns {string | null}
 */
export function assignmentDeliverablePdfUrl(assignment) {
  const url = String(assignment?.deliverable_pdf_url || '').trim()
  return url || null
}

/**
 * Run AI check on assignment deliverable PDF URL (direct PDF link required).
 * @param {object} assignment
 * @param {string} accessToken
 */
export async function checkAiFromAssignment(assignment, accessToken) {
  const url = assignmentDeliverablePdfUrl(assignment)
  if (!url) {
    throw new Error(
      'No PDF URL on this assignment. Add a direct PDF link (e.g. Supabase storage); Google Doc-only is not supported yet.',
    )
  }
  return checkAiFromPdfUrl(url, accessToken)
}

const PASSAGE_MIN_WORDS = 12
const PASSAGE_FLAG_SCORE = 0.62
const PASSAGE_MAX_CHUNKS = 14
const PASSAGE_MAX_SHOWN = 8

function passageWordCount(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
}

/** Split extracted PDF text into passages that can be scored separately. */
export function splitAiCheckPassages(text) {
  const raw = String(text || '').trim()
  if (!raw) return []

  let parts = raw
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => passageWordCount(p) >= PASSAGE_MIN_WORDS)

  if (parts.length < 2) {
    parts = raw
      .split(/(?<=[.!?])\s+/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter((p) => passageWordCount(p) >= PASSAGE_MIN_WORDS)
  }

  const grouped = []
  for (const part of parts) {
    const words = part.split(/\s+/).filter(Boolean)
    if (words.length <= 90) {
      grouped.push(part)
      continue
    }
    for (let i = 0; i < words.length; i += 70) {
      const chunk = words.slice(i, i + 70).join(' ')
      if (passageWordCount(chunk) >= PASSAGE_MIN_WORDS) grouped.push(chunk)
    }
  }

  if (grouped.length <= PASSAGE_MAX_CHUNKS) return grouped

  const sampled = []
  const last = grouped.length - 1
  for (let i = 0; i < PASSAGE_MAX_CHUNKS; i++) {
    const idx = Math.round((i * last) / (PASSAGE_MAX_CHUNKS - 1))
    if (!sampled.includes(grouped[idx])) sampled.push(grouped[idx])
  }
  return sampled
}

function excerptPassage(text, max = 280) {
  const t = String(text || '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  return `${t.slice(0, max).trim()}…`
}

/**
 * Score passages with the local TMR model so the submitter can see which parts look AI-written.
 * Uses the browser model only — do not fan this out to the edge function.
 * @param {string} text
 * @returns {Promise<Array<{ text: string, excerpt: string, ai_score: number }>>}
 */
export async function locateAiLikePassages(text) {
  const passages = splitAiCheckPassages(text)
  if (!passages.length) return []

  const { detectAiTextLocally } = await import('./localAiTextDetector')
  const scored = []
  for (const passage of passages) {
    try {
      const result = await detectAiTextLocally(passage)
      const aiScore = Number(result?.ai_score)
      if (!Number.isFinite(aiScore)) continue
      if (aiScore < PASSAGE_FLAG_SCORE) continue
      scored.push({
        text: passage,
        excerpt: excerptPassage(passage),
        ai_score: aiScore,
      })
    } catch (err) {
      console.warn('Passage AI check failed:', err)
    }
  }

  return scored.sort((a, b) => b.ai_score - a.ai_score).slice(0, PASSAGE_MAX_SHOWN)
}

/**
 * Extract text from a local proposal PDF and run the AI check, including passage highlights.
 * @param {File | Blob} file
 * @param {string} accessToken
 */
export async function checkAiFromPdfFile(file, accessToken) {
  let text
  try {
    const { extractFullPdfTextFromFile } = await import('./pdfExtractText')
    text = await extractFullPdfTextFromFile(file)
  } catch {
    throw new Error('Could not read the PDF. Try a text PDF rather than a scanned image.')
  }

  const trimmed = (text || '').trim()
  if (!trimmed) {
    throw new Error('PDF has no extractable text (likely a scanned/image-only document).')
  }

  const words = wordCount(trimmed)
  if (words < MIN_WORDS) {
    throw new Error(
      `Extracted text is too short for AI detection (${words} words; need at least ${MIN_WORDS}).`,
    )
  }

  const payload = trimmed.length > MAX_EXTRACT_CHARS ? trimmed.slice(0, MAX_EXTRACT_CHARS) : trimmed
  const result = await runAiTextCheck(payload, accessToken)

  let flaggedPassages = []
  try {
    flaggedPassages = await locateAiLikePassages(payload)
  } catch (err) {
    console.warn('Could not highlight AI-like passages:', err)
  }

  return { ...result, flagged_passages: flaggedPassages }
}
