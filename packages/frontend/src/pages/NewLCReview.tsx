import React, { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle, Loader2, AlertCircle, Sparkles } from 'lucide-react'
import { LCType } from '@lc-copilot/shared'
import { LCUploader } from '../components/lc/LCUploader'
import { api } from '../api/client'

type StepStatus = 'pending' | 'loading' | 'done' | 'error'

interface Step {
  label: string
  status: StepStatus
}

const LC_TYPE_OPTIONS = Object.values(LCType).map((v) => ({
  value: v,
  label: v.replace(/_/g, ' '),
}))

const SWIFT_MT700_SAMPLE = {
  applicantName: 'Meridian Industrial Trading FZE',
  lcType: LCType.USANCE,
  rawText: `:40A: IRREVOCABLE
:20: MT700-SAMPLE-DRAFT
:40E: UCP LATEST VERSION
:31D: 261231 LONDON
:50: MERIDIAN INDUSTRIAL TRADING FZE, JEBEL ALI, DUBAI, UAE
:59: HANSEN PRECISION TURBINES GMBH, HAMBURG, GERMANY
:32B: USD 1,450,000.00 approximately (tolerance plus/minus 15 percent).
:41D: AVAILABLE WITH ANY BANK BY DEFERRED PAYMENT AT 90 DAYS FROM BILL OF LADING DATE.
:44E: PORT OF LOADING: HAMBURG, GERMANY
:44F: PORT OF DISCHARGE: JEBEL ALI, UAE. LATEST SHIPMENT DATE 30 NOVEMBER 2026.
:46A:
1. Signed commercial invoice in triplicate.
2. Full set of Clean on Board Ocean Bills of Lading made out to order of Issuing Bank, marked freight prepaid.
3. Pre-shipment inspection certificate acceptable to applicant confirming satisfactory condition of goods.
:48: Documents must be presented within 10 days after date of shipment.
:49: WITHOUT
:47A: All bank charges outside the issuing bank are for beneficiary account. This credit shall be automatically renewed for successive 90-day periods unless notified by the issuing bank.`,
}

export const NewLCReview: React.FC = () => {
  const navigate = useNavigate()

  const [applicantName, setApplicantName] = useState('')
  const [referenceNumber, setReferenceNumber] = useState('')
  const [lcType, setLcType] = useState<LCType>(LCType.SIGHT)
  const [lcText, setLcText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [steps, setSteps] = useState<Step[]>([
    { label: 'Uploading Document', status: 'pending' },
    { label: 'Extracting Clauses', status: 'pending' },
    { label: 'Ready for Review', status: 'pending' },
  ])

  const updateStep = (index: number, status: StepStatus) => {
    setSteps((prev) =>
      prev.map((s, i) => (i === index ? { ...s, status } : s))
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!applicantName.trim()) {
      setError('Applicant name is required.')
      return
    }
    if (!lcText.trim()) {
      setError('Please provide the LC text.')
      return
    }

    setError(null)
    setSubmitting(true)

    // Reset steps
    setSteps([
      { label: 'Uploading Document', status: 'loading' },
      { label: 'Extracting Clauses', status: 'pending' },
      { label: 'Ready for Review', status: 'pending' },
    ])

    try {
      // Step 1: Create session
      const { sessionId } = await api.lc.createSession({
        applicantName: applicantName.trim(),
        referenceNumber: referenceNumber.trim() || undefined,
        lcType,
        rawText: lcText.trim(),
      })
      updateStep(0, 'done')

      // Step 2: Parse clauses
      updateStep(1, 'loading')
      await api.lc.parseSession(sessionId)
      updateStep(1, 'done')

      // Step 3: Ready
      updateStep(2, 'done')

      // Brief pause for UX
      await new Promise((r) => setTimeout(r, 600))
      navigate(`/lc/${sessionId}/review`)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Submission failed. Please try again.'
      setError(msg)
      setSubmitting(false)
      setSteps((prev) =>
        prev.map((s) => (s.status === 'loading' ? { ...s, status: 'error' } : s))
      )
    }
  }

  const loadSwiftSample = () => {
    setApplicantName(SWIFT_MT700_SAMPLE.applicantName)
    setReferenceNumber('')
    setLcType(SWIFT_MT700_SAMPLE.lcType)
    setLcText(SWIFT_MT700_SAMPLE.rawText)
    setError(null)
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">New LC Review</h1>
          <p className="text-sm text-gray-500 mt-1">
            Submit an LC for AI-powered clause analysis
          </p>
        </div>
        {!submitting && (
          <button
            type="button"
            onClick={loadSwiftSample}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1e3a5f] bg-blue-50 hover:bg-blue-100 border border-blue-200 px-3 py-2 rounded-lg transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Load SWIFT MT700 Sample
          </button>
        )}
      </div>

      {!submitting ? (
        <form onSubmit={handleSubmit} className="bg-white border border-gray-200 rounded-xl p-6 space-y-5">
          {/* Applicant Name */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Applicant Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={applicantName}
              onChange={(e) => setApplicantName(e.target.value)}
              placeholder="e.g. ABC Trading Co. Ltd"
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] focus:border-transparent"
              required
            />
          </div>

          {/* LC Reference */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              LC Reference{' '}
              <span className="text-gray-400 font-normal">(optional — auto-generated if blank)</span>
            </label>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="e.g. LC-2024-001234"
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] focus:border-transparent"
            />
          </div>

          {/* LC Type */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              LC Type <span className="text-red-500">*</span>
            </label>
            <select
              value={lcType}
              onChange={(e) => setLcType(e.target.value as LCType)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] focus:border-transparent bg-white"
            >
              {LC_TYPE_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {/* LC Text */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              LC Document <span className="text-red-500">*</span>
            </label>
            <LCUploader value={lcText} onChange={setLcText} />
          </div>

          {error && (
            <div className="flex items-start gap-2 text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <p className="text-sm">{error}</p>
            </div>
          )}

          <button
            type="submit"
            className="w-full bg-[#1e3a5f] hover:bg-[#2d6a9f] text-white font-semibold text-sm py-3 rounded-lg transition-colors"
          >
            Analyse LC
          </button>
        </form>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl p-8">
          <h2 className="text-base font-semibold text-gray-800 mb-6 text-center">
            Processing your LC...
          </h2>
          <div className="relative">
            {/* Vertical connecting line */}
            <div className="absolute left-[15px] top-8 bottom-8 w-px bg-gray-200 z-0" />

            <div className="space-y-6 relative z-10">
              {steps.map((step, i) => (
                <div key={i} className="flex items-center gap-4">
                  {/* Step icon */}
                  <div className={`w-8 h-8 flex items-center justify-center rounded-full flex-shrink-0 border-2 transition-all ${
                    step.status === 'done'
                      ? 'bg-green-500 border-green-500'
                      : step.status === 'loading'
                      ? 'bg-white border-[#1e3a5f]'
                      : step.status === 'error'
                      ? 'bg-red-50 border-red-400'
                      : 'bg-white border-gray-300'
                  }`}>
                    {step.status === 'loading' && <Loader2 className="w-4 h-4 text-[#1e3a5f] animate-spin" />}
                    {step.status === 'done'    && <CheckCircle className="w-5 h-5 text-white" />}
                    {step.status === 'error'   && <AlertCircle className="w-4 h-4 text-red-500" />}
                    {step.status === 'pending' && (
                      <span className="w-2.5 h-2.5 rounded-full bg-gray-300" />
                    )}
                  </div>

                  <div>
                    <p className={`text-sm font-semibold ${
                      step.status === 'done'    ? 'text-green-700'
                      : step.status === 'loading' ? 'text-[#1e3a5f]'
                      : step.status === 'error'   ? 'text-red-500'
                      : 'text-gray-400'
                    }`}>
                      {step.label}
                    </p>
                    {step.status === 'loading' && (
                      <p className="text-xs text-gray-400 mt-0.5">In progress...</p>
                    )}
                    {step.status === 'done' && (
                      <p className="text-xs text-green-500 mt-0.5">Complete</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {error && (
            <div className="mt-5 flex items-start gap-2 text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm">{error}</p>
                <button
                  onClick={() => setSubmitting(false)}
                  className="text-xs underline mt-1 hover:no-underline"
                >
                  Go back and try again
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
