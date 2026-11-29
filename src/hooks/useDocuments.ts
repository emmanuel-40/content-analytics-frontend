import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, apiUrl, getAccessToken, newIdempotencyKey, qs } from '@/lib/api'
import { queryKeys } from '@/lib/queryClient'
import type {
  ApiResponse,
  CursorPage,
  DocumentHistoryFilter,
  DocumentListItem,
  DocumentResponse,
  DocumentSearchFilter,
  DocumentStats,
  DocumentStatusDto,
  Paged,
} from '@/types/api'

/** WebSocket is primary, but polling guarantees the list eventually converges if a frame is missed. */
function pollWhileInFlight(content: DocumentListItem[] | undefined): number | false {
  return content?.some(
    (item) => item.status === 'UPLOADED' || item.status === 'PROCESSING',
  )
    ? 4000
    : false
}

function pollWhileInFlightPages(pages: CursorPage<DocumentListItem>[] | undefined): number | false {
  return pollWhileInFlight(pages?.flatMap((page) => page.content))
}

export function useDocumentList(page = 0, size = 12, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.documents, 'list', page, size],
    queryFn: () => apiClient.get<Paged<DocumentListItem>>(`/api/documents${qs({ page, size })}`),
    enabled,
    refetchInterval: (query) => pollWhileInFlight(query.state.data?.content),
  })
}

export function useDocumentSearch(filter: DocumentSearchFilter, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.documents, 'search', filter],
    queryFn: () => apiClient.post<Paged<DocumentListItem>>('/api/documents/search', filter),
    enabled,
    refetchInterval: (query) => pollWhileInFlight(query.state.data?.content),
  })
}

const historyKey = [...queryKeys.documents, 'history'] as const

/**
 * Infinite queries keep their page cursors, so a plain invalidate can mix an old cursor with a
 * refetched first page after an upload. Reset instead; mutations that change the set are rare.
 */
export function resetDocumentHistory(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.resetQueries({ queryKey: historyKey })
}

export function invalidateNonHistoryDocuments(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.documents,
    predicate: (query) => !query.queryKey.includes('history'),
  })
}

/** Cursor-paginated history. Changing a filter produces a new query key, so the cursor resets. */
export function useDocumentHistory(filter: DocumentHistoryFilter, enabled = true) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.documents, 'history', filter],
    queryFn: ({ pageParam }) =>
      apiClient.post<CursorPage<DocumentListItem>>('/api/documents/history', {
        ...filter,
        cursor: pageParam ?? undefined,
        limit: 12,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? null,
    enabled,
    refetchInterval: (query) => pollWhileInFlightPages(query.state.data?.pages),
  })
}

export function useDocumentStats(enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.documents, 'stats'],
    queryFn: () => apiClient.get<DocumentStats>('/api/documents/stats/overview'),
    enabled,
  })
}

export function useDocument(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.document(id ?? 'none'),
    queryFn: () => apiClient.get<DocumentResponse>(`/api/documents/${id}`),
    enabled: enabled && Boolean(id),
  })
}

/** Polls only while a document is still in flight; WebSocket is the primary channel. */
export function useDocumentStatus(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.document(id ?? 'none'), 'status'],
    queryFn: () => apiClient.get<DocumentStatusDto>(`/api/documents/${id}/status`),
    enabled: enabled && Boolean(id),
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === 'UPLOADED' || status === 'PROCESSING' ? 4000 : false
    },
  })
}

export function useUploadDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ file, description }: { file: File; description?: string }) => {
      const form = new FormData()
      form.append('file', file)
      if (description) form.append('description', description)
      return apiClient.upload<DocumentResponse>('/api/documents/upload', form, {
        idempotencyKey: newIdempotencyKey(),
      })
    },
    onSuccess: () => {
      void invalidateNonHistoryDocuments(queryClient)
      void resetDocumentHistory(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.subscription })
    },
  })
}

export function useDeleteDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/documents/${id}`),
    onSuccess: () => {
      void invalidateNonHistoryDocuments(queryClient)
      void resetDocumentHistory(queryClient)
    },
  })
}

export function useRetryDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.post<ApiResponse>(`/api/documents/${id}/retry`),
    onSuccess: () => {
      void invalidateNonHistoryDocuments(queryClient)
      void resetDocumentHistory(queryClient)
    },
  })
}

export async function downloadAnalysisReport(id: string, fileName: string) {
  const token = getAccessToken()
  const response = await fetch(`${apiUrl('/api/documents')}/${id}/report`, {
    credentials: 'include',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!response.ok) throw new Error('Report download failed')

  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'document'
  link.href = url
  link.download = `${baseName}-analysis.txt`
  link.click()
  URL.revokeObjectURL(url)
}
