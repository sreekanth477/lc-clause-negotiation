import React, { useRef, useState, useCallback } from 'react'
import axios from 'axios'
import { Upload, FileText, FileType, X, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react'
import { api } from '../../api/client'

interface LCUploaderProps {
  value: string
  onChange: (text: string) => void
}

type Tab = 'upload' | 'paste'

export const LCUploader: React.FC<LCUploaderProps> = ({ value, onChange }) => {
  const [tab, setTab] = useState<Tab>('paste')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [extractedChars, setExtractedChars] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleFile = useCallback(
    async (f: File) => {
      setFile(f)
      setUploadError(null)
      setExtractedChars(null)

      const lower = f.name.toLowerCase()
      const isPlainText = f.type === 'text/plain' || lower.endsWith('.txt') || lower.endsWith('.mt700')
      const isDocx =
        lower.endsWith('.docx') ||
        f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      const isPdf = lower.endsWith('.pdf') || f.type === 'application/pdf'

      if (!isPlainText && !isDocx && !isPdf) {
        setUploadError('Unsupported file format. Please upload a .txt, .mt700, .docx, or .pdf file.')
        onChange('')
        return
      }

      if (isPlainText) {
        const reader = new FileReader()
        reader.onload = (e) => {
          const text = ((e.target?.result as string) ?? '').replace(/^\uFEFF/, '').trim()
          if (text.length < 10) {
            setUploadError('The uploaded text file must contain at least 10 characters.')
            onChange('')
            return
          }
          onChange(text)
          setExtractedChars(text.length)
        }
        reader.onerror = () => {
          setUploadError('Failed to read the text file. Please try again or paste the text directly.')
          onChange('')
        }
        reader.readAsText(f)
        return
      }

      // Extract DOCX / PDF text on the backend via multer
      setExtracting(true)
      try {
        const result = await api.lc.extractFileText(f)
        onChange(result.text)
        setExtractedChars(result.text.length)
      } catch (err: unknown) {
        const msg = axios.isAxiosError(err)
          ? (err.response?.data as { message?: string } | undefined)?.message ?? err.message
          : err instanceof Error
            ? err.message
            : 'Failed to extract text from the uploaded file.'
        setUploadError(msg)
        onChange('')
      } finally {
        setExtracting(false)
      }
    },
    [onChange]
  )

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const dropped = e.dataTransfer.files[0]
      if (dropped) void handleFile(dropped)
    },
    [handleFile]
  )

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (f) void handleFile(f)
  }

  const clearFile = () => {
    setFile(null)
    setUploadError(null)
    setExtractedChars(null)
    onChange('')
    if (inputRef.current) inputRef.current.value = ''
  }

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  return (
    <div className="border border-gray-200 rounded-lg overflow-hidden">
      {/* Tabs */}
      <div className="flex border-b border-gray-200 bg-gray-50">
        <button
          type="button"
          onClick={() => setTab('upload')}
          className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
            tab === 'upload'
              ? 'bg-white text-[#1e3a5f] border-b-2 border-[#1e3a5f]'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          Upload File
        </button>
        <button
          type="button"
          onClick={() => setTab('paste')}
          className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
            tab === 'paste'
              ? 'bg-white text-[#1e3a5f] border-b-2 border-[#1e3a5f]'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          Paste / Edit Text
        </button>
      </div>

      {/* Upload panel */}
      {tab === 'upload' && (
        <div className="p-4 space-y-3">
          {file ? (
            <div className="flex items-center gap-3 p-3 bg-blue-50 border border-blue-200 rounded-lg">
              {file.name.toLowerCase().endsWith('.pdf') ? (
                <FileType className="w-8 h-8 text-red-500 flex-shrink-0" />
              ) : (
                <FileText className="w-8 h-8 text-blue-500 flex-shrink-0" />
              )}
              <div className="flex-1 overflow-hidden">
                <p className="text-sm font-medium text-gray-800 truncate">{file.name}</p>
                <p className="text-xs text-gray-500">{formatSize(file.size)}</p>
              </div>
              {extracting ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#1e3a5f]" />
              ) : (
                <button
                  type="button"
                  onClick={clearFile}
                  aria-label="Remove uploaded file"
                  className="text-gray-400 hover:text-gray-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <div
              onDrop={onDrop}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onClick={() => inputRef.current?.click()}
              className={`flex flex-col items-center justify-center gap-3 py-10 border-2 border-dashed rounded-lg cursor-pointer transition-colors ${
                dragging
                  ? 'border-[#1e3a5f] bg-blue-50'
                  : 'border-gray-300 hover:border-[#2d6a9f] hover:bg-gray-50'
              }`}
            >
              <Upload className="w-8 h-8 text-gray-400" />
              <div className="text-center">
                <p className="text-sm font-medium text-gray-700">
                  Drop file here or click to browse
                </p>
                <p className="text-xs text-gray-400 mt-1">PDF, DOCX, TXT, or MT700 supported</p>
              </div>
            </div>
          )}

          {extracting && (
            <p className="text-xs text-gray-500 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1e3a5f]" />
              Extracting readable LC text from document...
            </p>
          )}

          {extractedChars !== null && !uploadError && !extracting && (
            <div className="flex items-center justify-between text-xs text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                Extracted {extractedChars.toLocaleString()} characters ready for analysis.
              </span>
              <button
                type="button"
                onClick={() => setTab('paste')}
                className="font-semibold underline hover:no-underline"
              >
                Preview / Edit
              </button>
            </div>
          )}

          {uploadError && (
            <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-red-500" />
              <span>{uploadError}</span>
            </div>
          )}

          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.docx,.txt,.mt700"
            className="hidden"
            onChange={onInputChange}
          />
        </div>
      )}

      {/* Paste panel */}
      {tab === 'paste' && (
        <div className="p-4">
          <textarea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Paste raw LC text or SWIFT MT700 message here..."
            rows={12}
            className="w-full text-sm text-gray-800 placeholder-gray-400 border border-gray-200 rounded-lg p-3 resize-y focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] focus:border-transparent font-mono"
          />
        </div>
      )}
    </div>
  )
}
