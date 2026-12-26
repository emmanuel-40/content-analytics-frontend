import { Download, FileStack, RotateCcw, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { UploadCard } from '@/components/documents/UploadCard'
import { PageHeader } from '@/components/layout/AppShell'
import { ProgressBar, SentimentBadge, StatusBadge } from '@/components/shared/Status'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { EmptyState, Skeleton } from '@/components/ui/Feedback'
import { Input, Select } from '@/components/ui/Field'
import { useAccessToken } from '@/hooks/useAccessToken'
import { useAuth } from '@/hooks/useAuth'
import {
  applyDocumentProgress,
  downloadAnalysisReport,
  invalidateNonHistoryDocuments,
  refreshDocumentHistory,
  useDeleteDocument,
  useDocumentHistory,
  useRetryDocument,
} from '@/hooks/useDocuments'
import { useDocumentProgress } from '@/hooks/useDocumentProgress'
import { queryKeys } from '@/lib/queryClient'
import { apiClient } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/utils'
import { useQueryClient } from '@tanstack/react-query'
import type { DocumentHistoryFilter, DocumentListItem, DocumentResponse, DocumentStatus } from '@/types/api'

function seedDocumentDetail(
  item: DocumentListItem,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  const sentiment =
    item.sentiment === 'POSITIVE' || item.sentiment === 'NEUTRAL' || item.sentiment === 'NEGATIVE'
      ? item.sentiment
      : undefined
  queryClient.setQueryData<DocumentResponse>(queryKeys.document(item.id), (old) => {
    const next: DocumentResponse = { ...old, ...item, sentiment }
    if (old?.summary && !item.summary) next.summary = old.summary
    if (old?.keyTopics) next.keyTopics = old.keyTopics
    if (old?.confidenceScore != null) next.confidenceScore = old.confidenceScore
    if (old?.processingCompletedAt && !item.processingCompletedAt) next.processingCompletedAt = old.processingCompletedAt
    return next
  })
}

function prefetchDocumentDetail(
  item: DocumentListItem,
  queryClient: ReturnType<typeof useQueryClient>,
) {
  seedDocumentDetail(item, queryClient)
  void queryClient.prefetchQuery({
    queryKey: queryKeys.document(item.id),
    queryFn: () => apiClient.get<DocumentResponse>(`/api/documents/${item.id}`),
    staleTime: 0,
  })
}

export function DocumentsPage() {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [pendingDelete, setPendingDelete] = useState<{ id: string; fileName: string } | null>(null)
  const { user } = useAuth()
  const token = useAccessToken()
  const queryClient = useQueryClient()

  useDocumentProgress(user?.id, token, (message) => {
    applyDocumentProgress(queryClient, message)
    void invalidateNonHistoryDocuments(queryClient)
    if (message.messageType === 'PROCESSING_COMPLETED' || message.messageType === 'PROCESSING_FAILED') {
      void refreshDocumentHistory(queryClient)
    }
  })

  const filters = useMemo<DocumentHistoryFilter>(
    () => ({ fileName: query || undefined, status: status || undefined }),
    [query, status],
  )
  const {
    data,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useDocumentHistory(filters)
  const documents = data?.pages.flatMap((page) => page.content) ?? []
  const deleteDocument = useDeleteDocument()
  const retry = useRetryDocument()

  return (
    <>
      <PageHeader
        title="Documents"
        description="Upload, track and revisit every analysis."
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-600" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by filename…"
                className="pl-9"
              />
            </div>
            <Select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="sm:w-44"
            >
              <option value="">All statuses</option>
              {(['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'] as DocumentStatus[]).map((item) => (
                <option key={item} value={item}>{item.toLowerCase()}</option>
              ))}
            </Select>
          </Card>

          <Card className="overflow-hidden">
            {isLoading ? (
              <div className="space-y-3 p-5">
                {[1, 2, 3, 4].map((key) => <Skeleton key={key} className="h-14 w-full" />)}
              </div>
            ) : !documents.length ? (
              <div className="p-5">
                <EmptyState
                  icon={<FileStack className="h-5 w-5" />}
                  title="Nothing here yet"
                  description={query || status ? 'Try a different search.' : 'Upload a document to get started.'}
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed text-left text-sm">
                    <thead className="border-b border-ink-800 text-[11px] uppercase tracking-wider text-zinc-500">
                      <tr>
                        <th className="w-[42%] px-5 py-3 font-semibold">Document</th>
                        <th className="w-[14%] px-3 py-3 font-semibold">Status</th>
                        <th className="hidden w-[10%] px-3 py-3 font-semibold md:table-cell">Words</th>
                        <th className="hidden w-[14%] px-3 py-3 font-semibold lg:table-cell">Created</th>
                        <th className="w-[20%] px-5 py-3 text-right font-semibold">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-800">
                      {documents.map((document) => (
                        <tr key={document.id} className="transition hover:bg-ink-900/60">
                          <td className="max-w-0 px-5 py-3.5">
                            <Link
                              to={`/app/documents/${document.id}`}
                              onClick={() => seedDocumentDetail(document, queryClient)}
                              onPointerEnter={() => prefetchDocumentDetail(document, queryClient)}
                              onFocus={() => prefetchDocumentDetail(document, queryClient)}
                              className="block truncate font-medium text-zinc-200 hover:text-signal-300"
                            >
                              {document.fileName}
                            </Link>
                            <p className="mt-0.5 truncate text-xs text-zinc-600">
                              {document.fileSize ? formatBytes(document.fileSize) : 'N/A'}
                              {document.sentiment && <> · <SentimentBadge sentiment={document.sentiment} /></>}
                            </p>
                            {document.summary && (
                              <p className="mt-1 truncate text-xs text-zinc-500" title={document.summary}>
                                {document.summary}
                              </p>
                            )}
                            {document.status === 'FAILED' && document.processingError && (
                              <p className="mt-1 truncate text-xs text-red-400">{document.processingError}</p>
                            )}
                            {document.status === 'PROCESSING' && (
                              <ProgressBar className="mt-2 max-w-52" value={document.processingProgress ?? 0} />
                            )}
                          </td>
                          <td className="px-3 py-3.5"><StatusBadge status={document.status} /></td>
                          <td className="hidden px-3 py-3.5 text-zinc-400 md:table-cell">{document.wordCount ?? 'N/A'}</td>
                          <td className="hidden px-3 py-3.5 text-xs text-zinc-500 lg:table-cell">{formatDate(document.createdAt)}</td>
                          <td className="px-5 py-3.5">
                            <div className="flex justify-end gap-1 whitespace-nowrap">
                              {document.status === 'FAILED' && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Retry processing"
                                  onClick={() =>
                                    retry.mutate(document.id, {
                                      onSuccess: () => toast.success('Queued for re-processing'),
                                      onError: () => toast.error('Could not retry this document'),
                                    })
                                  }
                                >
                                  <RotateCcw className="h-4 w-4" />
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Download analysis report"
                                title={document.status === 'COMPLETED' ? 'Download analysis report' : 'Report available after analysis completes'}
                                disabled={document.status !== 'COMPLETED'}
                                onClick={() =>
                                  downloadAnalysisReport(document.id, document.fileName)
                                    .then(() => toast.success('Report downloaded'))
                                    .catch(() => toast.error('Report download failed'))
                                }
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label="Delete document"
                                title="Delete document"
                                onClick={() => setPendingDelete({ id: document.id, fileName: document.fileName })}
                              >
                                <Trash2 className="h-4 w-4 text-red-400" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {hasNextPage && (
                  <div className="flex justify-center border-t border-ink-800 px-5 py-3">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isFetchingNextPage}
                      onClick={() => void fetchNextPage()}
                    >
                      {isFetchingNextPage ? 'Loading more…' : 'Load more'}
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        </div>

        <div>
          <UploadCard />
        </div>
      </div>

      {pendingDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete document"
          onClick={() => { if (!deleteDocument.isPending) setPendingDelete(null) }}
          onKeyDown={(e) => { if (e.key === 'Escape' && !deleteDocument.isPending) setPendingDelete(null) }}
        >
          <div className="w-full max-w-md rounded-2xl border border-ink-700 bg-ink-900 p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold text-white">Delete document?</h2>
            <p className="mt-2 text-sm text-zinc-400">
              <span className="font-medium text-zinc-200">{pendingDelete.fileName}</span> will be permanently deleted. This can’t be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPendingDelete(null)} disabled={deleteDocument.isPending}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const target = pendingDelete
                  deleteDocument.mutate(target.id, {
                    onSuccess: () => {
                      toast.success('Document deleted')
                      setPendingDelete(null)
                    },
                    onError: () => toast.error('Could not delete this document'),
                  })
                }}
                disabled={deleteDocument.isPending}
              >
                {deleteDocument.isPending ? 'Deleting...' : 'Delete document'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
