import React, { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { checkAiFromPdfFile } from '../../lib/checkAiText'
import AiCheckResultPanel, { AiScoreBadge } from '../../components/AiCheckResultPanel'

const WARNING_SCORE = 0.55

function resultLooksAiLike(result) {
  if (!result) return false
  if (Number(result.ai_score) >= WARNING_SCORE) return true
  return Array.isArray(result.flagged_passages) && result.flagged_passages.length > 0
}

/**
 * Auto-runs the proposal AI checker after a PDF is chosen, and warns before submit.
 */
export default function BillUploadAiCheck({ file, onGateChange }) {
  const [status, setStatus] = useState('idle')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [showDetails, setShowDetails] = useState(false)

  useEffect(() => {
    setAcknowledged(false)
    setShowDetails(false)
    setResult(null)
    setError('')

    if (!file) {
      setStatus('idle')
      onGateChange?.({ ready: true, flagged: false })
      return undefined
    }

    let cancelled = false
    setStatus('checking')
    onGateChange?.({ ready: false, flagged: false })

    ;(async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession()
        if (!session?.access_token) {
          throw new Error('You must be signed in to check the proposal.')
        }
        const data = await checkAiFromPdfFile(file, session.access_token)
        if (cancelled) return
        setResult(data)
        setStatus('done')
      } catch (err) {
        if (cancelled) return
        console.error('Proposal AI check error:', err)
        setError(err?.message || 'Could not check this PDF for AI-generated writing.')
        setStatus('error')
      }
    })()

    return () => {
      cancelled = true
    }
  }, [file])

  const flagged = status === 'done' && resultLooksAiLike(result)
  const ready = status === 'idle' || status === 'error' || status === 'done'
  const submitAllowed = !file || (ready && (!flagged || acknowledged))

  useEffect(() => {
    onGateChange?.({ ready: submitAllowed, flagged, checking: status === 'checking' })
  }, [submitAllowed, flagged, status, onGateChange])

  if (!file || status === 'idle') return null

  return (
    <div className="border rounded p-3 mb-3 bg-white">
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <span className="fw-semibold">
          <i className="bi bi-robot me-1"></i>
          AI writing check
        </span>
        {status === 'done' && <AiScoreBadge aiScore={result?.ai_score} />}
      </div>

      {status === 'checking' && (
        <p className="small text-muted mb-0">
          <span className="spinner-border spinner-border-sm me-2" role="status"></span>
          Checking this proposal for AI-generated writing. The first check can take a minute while the detector loads.
        </p>
      )}

      {status === 'error' && (
        <p className="small text-muted mb-0">
          Could not finish the AI check: {error} You can still submit. Reviewers may run the check later.
        </p>
      )}

      {status === 'done' && result && (
        <>
          {flagged ? (
            <div className="alert alert-warning small py-2 mb-2">
              This proposal looks like it may include AI-generated writing. Please revise the flagged
              parts in your own words before you submit. Detectors can be wrong, so this is a warning,
              not a rejection.
            </div>
          ) : (
            <p className="small mb-2">
              This check did not find strong signs of AI-generated writing. Please still submit work you wrote
              yourself.
            </p>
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
              The overall score is high, but this check could not isolate individual passages. Please reread the
              whole proposal and revise anything that sounds generic or machine-written.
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

          {flagged && (
            <div className="form-check mt-2">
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
        </>
      )}
    </div>
  )
}
