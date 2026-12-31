import { useState, useRef, useCallback, useEffect } from 'react'
import { useLCStore } from '../store/lcStore'
import type { ClauseAnalysisSSEEvent } from '@lc-copilot/shared'

interface UseClauseReviewResult {
  startAnalysis: () => void
  isAnalysing: boolean
  progress: { total: number; completed: number; status: string; errorMessage?: string }
}

type AnalysisMessage =
  | ClauseAnalysisSSEEvent
  | { type: 'COMPLETE' }
  | { type: 'PROGRESS'; total: number; completed: number }
  | { type: 'ERROR'; message: string }
  | { clauseId: string; clauseIndex: number; error: string }

export function useClauseReview(sessionId: string): UseClauseReviewResult {
  const { updateClauseAnalysis, setAnalysisProgress, clauses } = useLCStore()
  const [isAnalysing, setIsAnalysing] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)

  useEffect(() => () => controllerRef.current?.abort(), [])

  const startAnalysis = useCallback(() => {
    if (isAnalysing) return

    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    const token = localStorage.getItem('lc_token')
    let completed = 0
    let errorCount = 0
    let receivedComplete = false

    setIsAnalysing(true)
    setAnalysisProgress({ status: 'analysing', total: clauses.length, completed: 0, errorMessage: undefined })

    const handleMessage = (message: AnalysisMessage) => {
      if ('type' in message) {
        if (message.type === 'COMPLETE') {
          receivedComplete = true
          return
        }
        if (message.type === 'ERROR') {
          errorCount += 1
          return
        }
        if (message.type === 'PROGRESS') {
          setAnalysisProgress({ total: message.total, completed: message.completed, status: 'analysing' })
          return
        }
      }

      if ('error' in message) {
        errorCount += 1
        completed += 1
        setAnalysisProgress({ completed, status: 'analysing' })
        return
      }

      updateClauseAnalysis(message.clauseId, message.analysis, message.alternatives)
      completed += 1
      setAnalysisProgress({ completed, status: 'analysing' })
    }

    const readStream = async () => {
      try {
        const response = await fetch(`/api/lc/sessions/${sessionId}/analyse`, {
          method: 'POST',
          headers: {
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: controller.signal,
        })

        if (response.status === 401) {
          localStorage.removeItem('lc_token')
          localStorage.removeItem('lc_user')
          window.location.href = '/login'
          return
        }

        if (response.status === 429) {
          let message = 'Too many analysis requests. Please wait a few minutes and try again.'
          try {
            const payload = (await response.json()) as { message?: string }
            if (payload?.message) message = payload.message
          } catch {
            // Use default rate-limit message
          }
          setAnalysisProgress({ status: 'error', errorMessage: message })
          return
        }

        if (!response.ok) {
          throw new Error(`Analysis request failed (HTTP ${response.status})`)
        }
        if (!response.body) throw new Error('Analysis stream is unavailable')

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        const consumeBlock = (block: string) => {
          const data = block
            .split(/\r?\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trimStart())
            .join('\n')
          if (data) handleMessage(JSON.parse(data) as AnalysisMessage)
        }

        while (true) {
          const { value, done } = await reader.read()
          buffer += decoder.decode(value, { stream: !done })
          const blocks = buffer.split(/\r?\n\r?\n/)
          buffer = blocks.pop() ?? ''
          blocks.forEach(consumeBlock)
          if (done) break
        }
        if (buffer.trim()) consumeBlock(buffer)

        setAnalysisProgress({
          total: clauses.length,
          completed,
          status: receivedComplete && errorCount === 0 ? 'complete' : 'error',
          errorMessage: undefined,
        })
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error('Clause analysis failed:', error)
          setAnalysisProgress({
            status: 'error',
            errorMessage: error instanceof Error ? error.message : undefined,
          })
        }
      } finally {
        if (controllerRef.current === controller) controllerRef.current = null
        setIsAnalysing(false)
      }
    }

    void readStream()
  }, [sessionId, isAnalysing, clauses.length, updateClauseAnalysis, setAnalysisProgress])

  return { startAnalysis, isAnalysing, progress: useLCStore((state) => state.analysisProgress) }
}
