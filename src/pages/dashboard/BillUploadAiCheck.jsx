import React, { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { checkAiFromDocUrl, checkAiFromPdfFile, isGoogleDocUrl } from '../../lib/checkAiText'
import AiCheckResultPanel, { AiScoreBadge } from '../../components/AiCheckResultPanel'

const WARNING_SCORE = 0.55
const DOC_DEBOUNCE_MS = 700

function resultLooksAiLike(result) {
  if (!result) return false
  if (Number(result.ai_score) >= WARNING_SCORE) return true
  return Array.isArray(result.flagged_passages) && result.flagged_passages.length > 0
}

async function accessToken() {
  const {
    data: { session },
  } = await supabase.auth.getSession()
  if (!session?.access_token) {
    throw new Error('You must be signed in to check the proposal.')
  }
  return session.access_token
}

function SourceResult({ title, status, result, error }) {
  if (status === 'idle') return null
  return (
    <div className="mb-3">
      <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
        <span className="fw-semibold">{title}</span>
        {status === 'done' && <AiScoreBadge aiScore={result?.ai_score} />}
      </div>
      {status === 'checking' && (
        <p className="small text-muted mb-0">
          <span className="spinner-border spinner-border-sm me-2" role="status"></span>
          Checking for AI-generated writing…
        </p>
      )}
      {status === 'error' && (
        <p className="small text-muted mb-0">
          Could not finish this check: {error}
        </p>
      )}
      {status === 'done' && result && (
        <SourceDetails result={result} />
      )}
    </div>
  )
}

function SourceDetails({ result }) {
  const [showDetails, setShowDetails] = useState(false)
  const flagged = resultLooksAiLike(result)
  return (
    <>
      {flagged ? (
        <div className="alert alert-warning small py-2 mb-2">
          This looks like it may include AI-generated writing. Please revise the flagged parts in your
          own words before you submit.
        </div>
      ) : (
        <p className="small mb-2">This check did not find strong signs of AI-generated writing.</p>
      )}
      {Array.isArray(result.flagged_passages) && result.flagged_passages.length > 0 && (
        <div className="mb-2">
          <div className="small fw-semibold mb-1">Passages that look more like AI writing</div>
          <ul className="small mb-0 ps-3">
            {result.flagged_passages.map((passage, index) => (
              <li key={`${index}-${passage.excerpt.slice(0, 24)}`} className="mb-2">
                <span className="badge bg-warning text-dark me-1">
                  {Math.round((passage.ai_score || 0) * 100)}% AI
                </span>
                <mark className="bg-warning-subtle">{passage.excerpt}</mark>
              </li>
            ))}
          </ul>
        </div>
      )}
      {flagged && Array.isArray(result.flagged_passages) && result.flagged_passages.length === 0 && (
        <p className="small text-muted mb-2">
          The overall score is high, but this check could not isolate individual passages. Please reread
          the writing and revise anything that sounds generic or machine-written.
        </p>
      )}
      <button
        type="button"
        className="btn btn-link btn-sm px-0"
        onClick={() => setShowDetails((open) => !open)}
      >
        {showDetails ? 'Hide detector details' : 'Show detector details'}
      </button>
      {showDetails && <AiCheckResultPanel result={result} />}
    </>
  )
}

/**
 * Auto-runs the proposal AI checker on the PDF and, when possible, the Google Doc link.
 */
export default function BillUploadAiCheck({ file, docUrl, onGateChange }) {
  const [pdfStatus, setPdfStatus] = useState('idle')
  const [pdfResult, setPdfResult] = useState(null)
  const [pdfError, setPdfError] = useState('')
  const [docStatus, setDocStatus] = useState('idle')
  const [docResult, setDocResult] = useState(null)
  const [docError, setDocError] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)

  const trimmedDoc = String(docUrl || '').trim()
  const docCheckable = isGoogleDocUrl(trimmedDoc)

  useEffect(() => {
    setAcknowledged(false)
    setPdfResult(null)
    setPdfError('')

    if (!file) {
      setPdfStatus('idle')
      return undefined
    }

    let cancelled = false
    setPdfStatus('checking')

    ;(async () => {
      try {
        const token = await accessToken()
        const data = await checkAiFromPdfFile(file, token)
        if (cancelled) return
        setPdfResult(data)
        setPdfStatus('done')
      } catch (err) {
        if (cancelled) return
        console.error('Proposal PDF AI check error:', err)
        setPdfError(err?.message || 'Could not check this PDF for AI-generated writing.')
        setPdfStatus('error')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [file])

  useEffect(() => {
    setAcknowledged(false)
    setDocResult(null)
    setDocError('')

    if (!docCheckable) {
      setDocStatus('idle')
      return undefined
    }

    let cancelled = false
    setDocStatus('checking')
    const timer = setTimeout(() => {
      ;(async () => {
        try {
          const token = await accessToken()
          const data = await checkAiFromDocUrl(trimmedDoc, token)
          if (cancelled) return
          setDocResult(data)
          setDocStatus('done')
        } catch (err) {
          if (cancelled) return
          console.error('Proposal Google Doc AI check error:', err)
          setDocError(
            err?.message ||
              'Could not read the Google Doc. Share it as Anyone with the link can view.',
          )
          setDocStatus('error')
        }
      })()
    }, DOC_DEBOUNCE_MS)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [trimmedDoc, docCheckable])

  const pdfFlagged = pdfStatus === 'done' && resultLooksAiLike(pdfResult)
  const docFlagged = docStatus === 'done' && resultLooksAiLike(docResult)
  const flagged = pdfFlagged || docFlagged
  const checking = pdfStatus === 'checking' || docStatus === 'checking'
  const pdfReady = !file || pdfStatus === 'done' || pdfStatus === 'error'
  const docReady = !docCheckable || docStatus === 'done' || docStatus === 'error'
  const submitAllowed = pdfReady && docReady && (!flagged || acknowledged)

  useEffect(() => {
    onGateChange?.({ ready: submitAllowed, flagged, checking })
  }, [submitAllowed, flagged, checking, onGateChange])

  const showPanel = !!file || docCheckable || (!!trimmedDoc && trimmedDoc.length > 12)
  if (!showPanel) return null

  return (
    <div className="border rounded p-3 mb-3 bg-white">
      <div className="fw-semibold mb-2">
        <i className="bi bi-robot me-1"></i>
        AI writing check
      </div>
      <p className="small text-muted mb-3">
        The site checks the uploaded PDF. If the proposal link is a Google Doc shared as Anyone with
        the link can view, it also checks that doc. Detectors can be wrong, so this is a warning, not a
        rejection.
      </p>

      {!!trimmedDoc && !docCheckable && (
        <p className="small text-muted mb-3">
          This proposal link is not a Google Doc, so only the PDF can be checked.
        </p>
      )}

      <SourceResult title="PDF" status={file ? pdfStatus : 'idle'} result={pdfResult} error={pdfError} />
      <SourceResult title="Google Doc" status={docStatus} result={docResult} error={docError} />

      {flagged && (
        <div className="form-check mt-1">
          <input
            className="form-check-input"
            type="checkbox"
            id="bill-upload-ai-ack"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <label className="form-check-label small" htmlFor="bill-upload-ai-ack">
            I reviewed the flagged writing and revised my proposal, or I understand this check can be wrong.
          </label>
        </div>
      )}
    </div>
  )
}
