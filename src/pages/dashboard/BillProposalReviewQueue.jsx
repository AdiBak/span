import React, { useState } from 'react'

/**
 * Policy team leads: review bill proposals submitted by members of their teams.
 * Bills arrive with status under_review (see DashboardPage handleSaveBill).
 */
export default function BillProposalReviewQueue({
  bills = [],
  memberNameById,
  getBillPdfUrl,
  formatDate,
  onApprove,
  onReject,
}) {
  const [notesByBillId, setNotesByBillId] = useState({})
  const [busyBillId, setBusyBillId] = useState(null)

  async function run(billId, fn) {
    setBusyBillId(billId)
    try {
      await fn()
    } finally {
      setBusyBillId(null)
    }
  }

  return (
    <section className="mt-5">
      <h3 className="mb-2">Bill proposals to review</h3>
      <p className="text-muted small mb-3">
        Proposals submitted by members of your teams. Approved bills go live on the Bills page.
      </p>

      {bills.length === 0 ? (
        <p className="text-muted mb-0">No proposals waiting for review.</p>
      ) : (
        <div className="list-group">
          {bills.map((bill) => {
            const submitter = memberNameById.get(String(bill.submitted_by)) || 'Unknown member'
            const pdfUrl = getBillPdfUrl ? getBillPdfUrl(bill) : null
            const busy = busyBillId === bill.bill_id
            return (
              <div key={bill.bill_id} className="list-group-item">
                <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
                  <div className="min-w-0">
                    <div className="fw-semibold">
                      {bill.state} · {bill.name}{' '}
                      <span className="badge bg-light text-dark border ms-1">{bill.position}</span>
                    </div>
                    <div className="small text-muted">
                      Submitted by {submitter}
                      {bill.submitted_at ? ` · ${formatDate(bill.submitted_at)}` : ''}
                    </div>
                    {bill.description && <div className="small mt-1">{bill.description}</div>}
                    <div className="small mt-1 d-flex flex-wrap gap-3">
                      {bill.google_doc_link && (
                        <a href={bill.google_doc_link} target="_blank" rel="noopener noreferrer">
                          Proposal doc
                        </a>
                      )}
                      {pdfUrl && (
                        <a href={pdfUrl} target="_blank" rel="noopener noreferrer">
                          Proposal PDF
                        </a>
                      )}
                      {bill.legiscan_link && (
                        <a href={bill.legiscan_link} target="_blank" rel="noopener noreferrer">
                          LegiScan
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="d-flex flex-column gap-2" style={{ minWidth: 240 }}>
                    <input
                      type="text"
                      className="form-control form-control-sm"
                      placeholder="Review notes (optional, sent with a rejection)"
                      value={notesByBillId[bill.bill_id] || ''}
                      onChange={(e) =>
                        setNotesByBillId((prev) => ({ ...prev, [bill.bill_id]: e.target.value }))
                      }
                      disabled={busy}
                    />
                    <div className="d-flex gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-success flex-fill"
                        disabled={busy}
                        onClick={() => run(bill.bill_id, () => onApprove(bill))}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger flex-fill"
                        disabled={busy}
                        onClick={() =>
                          run(bill.bill_id, () => onReject(bill, notesByBillId[bill.bill_id] || ''))
                        }
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
