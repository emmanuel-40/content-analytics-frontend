import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query'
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
  DocumentStatus,
  DocumentStatusDto,
  Paged,
  WebSocketProgressMessage,
} from '@/types/api'

/** WebSocket is primary, but polling guarantees the list eventually converges if a frame is missed. */
function pollWhileInFlight(content: DocumentListItem[] | undefined): number | false {
  return content?.some(isInFlightDocument) ? 4000 : false
}

function pollWhileInFlightPages(pages: CursorPage<DocumentListItem>[] | undefined): number | false {
  return pollWhileInFlight(pages?.flatMap((page) => page.content))
}

const PROGRESS_STATUSES = new Set<DocumentStatus>(['UPLOADED', 'PROCESSING', 'COMPLETED', 'FAILED'])

/**
 * A terminal socket frame is authoritative: it is sent only after the status is committed.
 * Remember it so a REST poll that was already in flight cannot put the row back to
 * "analysing" after the job has finished.
 */
const terminalStatuses = new Map<string, DocumentStatus>()

function reconcileTerminalStatus<T extends object>(item: T): T {
  if (!item || typeof item !== 'object') return item
  const id = 'id' in item
    ? (item as { id?: unknown }).id
    : 'documentId' in item
      ? (item as { documentId?: unknown }).documentId
      : undefined
  if (typeof id !== 'string') return item
  const terminal = terminalStatuses.get(id)
  if (!terminal) return item
  if ('status' in item && (item as { status?: unknown }).status === terminal) return item
  return {
    ...item,
    status: terminal,
    processingProgress: terminal === 'COMPLETED' ? 100 : 0,
    isCompleted: terminal === 'COMPLETED',
    isFailed: terminal === 'FAILED',
  } as T
}

function isInFlightDocument(item: DocumentListItem): boolean {
  if (item.status !== 'UPLOADED' && item.status !== 'PROCESSING') return false
  return !terminalStatuses.has(item.id)
}

/** Apply a socket frame directly to one cached document, without waiting for a REST fetch. */
function patchCachedDocument<T extends object>(item: T, message: WebSocketProgressMessage): T {
  const cachedId = 'id' in item
    ? (item as { id?: unknown }).id
    : (item as { documentId?: unknown }).documentId
  if (typeof cachedId === 'string' && cachedId !== message.documentId) return item

  const patch: Record<string, unknown> = {}
  if (message.status && PROGRESS_STATUSES.has(message.status)) patch.status = message.status
  if (typeof message.progress === 'number') patch.processingProgress = message.progress
  if (message.summary !== undefined) patch.summary = message.summary
  if (message.keyTopics !== undefined) patch.keyTopics = message.keyTopics
  if (message.sentiment !== undefined) patch.sentiment = message.sentiment
  if (message.confidenceScore !== undefined) patch.confidenceScore = message.confidenceScore
  if (message.wordCount !== undefined) patch.wordCount = message.wordCount
  if (message.errorMessage !== undefined) patch.processingError = message.errorMessage
  if (message.messageType === 'PROCESSING_COMPLETED' && message.timestamp) {
    patch.processingCompletedAt = message.timestamp
    patch.isCompleted = true
    patch.isFailed = false
  }
  if (message.messageType === 'PROCESSING_FAILED') {
    patch.isCompleted = false
    patch.isFailed = true
  }
  if (Object.keys(patch).length === 0) return item
  return { ...item, ...patch } as T
}

/**
 * Handles both infinite history data ({ pages: [{ content }] }), paged list/search data
 * ({ content }), and single document/status caches.
 */
function patchCachedDocuments<T>(data: T, message: WebSocketProgressMessage): T {
  if (!data || typeof data !== 'object') return data

  const pages = (data as { pages?: unknown }).pages
  if (Array.isArray(pages)) {
    return {
      ...data,
      pages: pages.map((page) => {
        if (!page || typeof page !== 'object') return page
        const content = (page as { content?: unknown }).content
        if (!Array.isArray(content)) return page
        return {
          ...page,
          content: content.map((item) =>
            item && typeof item === 'object' ? patchCachedDocument(item as object, message) : item,
          ),
        }
      }),
    } as T
  }

  const content = (data as { content?: unknown }).content
  if (Array.isArray(content)) {
    return {
      ...data,
      content: content.map((item) =>
        item && typeof item === 'object' ? patchCachedDocument(item as object, message) : item,
      ),
    } as T
  }

  if ('id' in data || 'documentId' in data) {
    return patchCachedDocument(data as object, message) as T
  }
  return data
}

/**
 * WebSocket frames are the primary progress channel. Mutate the caches immediately so the
 * status pill and progress bar move at frame time; REST polling remains only a fallback.
 */
export function applyDocumentProgress(
  queryClient: ReturnType<typeof useQueryClient>,
  message: WebSocketProgressMessage,
) {
  if (!message.documentId) return

  if (message.messageType === 'PROCESSING_COMPLETED' || message.messageType === 'PROCESSING_FAILED') {
    terminalStatuses.set(
      message.documentId,
      message.messageType === 'PROCESSING_COMPLETED' ? 'COMPLETED' : 'FAILED',
    )
  } else if (
    terminalStatuses.has(message.documentId)
    && message.status === 'PROCESSING'
    && (message.progress ?? 100) <= 30
  ) {
    // A retry starts a new attempt at 10/30%, so the old terminal state is stale.
    terminalStatuses.delete(message.documentId)
  }

  queryClient.setQueriesData({ queryKey: queryKeys.documents }, (old: unknown) =>
    patchCachedDocuments(old, message),
  )
}

export function clearDocumentTerminalState(id: string) {
  terminalStatuses.delete(id)
}

export function useDocumentList(page = 0, size = 12, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.documents, 'list', page, size],
    queryFn: async () => {
      const pageData = await apiClient.get<Paged<DocumentListItem>>(
        `/api/documents${qs({ page, size })}`,
      )
      return { ...pageData, content: pageData.content.map(reconcileTerminalStatus) }
    },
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
 * Refresh history without dropping the cached page data. `resetQueries` briefly shows the
 * skeleton and reads like a page reload on upload; invalidation keeps the table mounted while
 * the first page is reconciled with the server.
 */
export function refreshDocumentHistory(queryClient: ReturnType<typeof useQueryClient>) {
  return queryClient.invalidateQueries({ queryKey: historyKey })
}

/** Insert the uploaded row into the open table immediately, with no refetch or skeleton. */
function addUploadedDocumentToHistory(
  queryClient: ReturnType<typeof useQueryClient>,
  document: DocumentResponse,
) {
  const item: DocumentListItem = {
    id: document.id,
    fileName: document.fileName,
    fileSize: document.fileSize,
    status: document.status,
    processingProgress: document.processingProgress,
    sentiment: document.sentiment,
    wordCount: document.wordCount,
    summary: document.summary,
    processingError: document.processingError,
    createdAt: document.createdAt,
    processingCompletedAt: document.processingCompletedAt,
  }

  queryClient.getQueryCache().findAll({ queryKey: historyKey }).forEach((query) => {
    const filter = query.queryKey.at(-1) as DocumentHistoryFilter | undefined
    if (filter?.status && filter.status !== 'UPLOADED' && filter.status !== 'PROCESSING') return
    if (
      filter?.fileName
      && !document.fileName.toLowerCase().includes(filter.fileName.toLowerCase())
    ) return

    queryClient.setQueryData<InfiniteData<CursorPage<DocumentListItem>, string | null>>(
      query.queryKey,
      (old) => {
        if (!old?.pages?.length) return old
        const [first, ...rest] = old.pages
        if (!first || !Array.isArray(first.content)) return old
        if (first.content.some((entry) => entry.id === item.id)) return old
        return {
          ...old,
          pages: [{ ...first, content: [item, ...first.content] }, ...rest],
        }
      },
    )
  })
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
    queryFn: async ({ pageParam }) => {
      const pageData = await apiClient.post<CursorPage<DocumentListItem>>('/api/documents/history', {
        ...filter,
        cursor: pageParam ?? undefined,
        limit: 12,
      })
      return { ...pageData, content: pageData.content.map(reconcileTerminalStatus) }
    },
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
    // The list row is seeded to avoid a loader flash, but it has no summary yet.
    // Revalidate on mount so the cached row is shown immediately and then filled in.
    staleTime: 0,
  })
}

/** Polls only while a document is still in flight; WebSocket is the primary channel. */
export function useDocumentStatus(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.document(id ?? 'none'), 'status'],
    queryFn: async () => {
      const statusData = await apiClient.get<DocumentStatusDto>(`/api/documents/${id}/status`)
      return reconcileTerminalStatus(statusData)
    },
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
    onSuccess: (document) => {
      addUploadedDocumentToHistory(queryClient, document)
      // No history refetch here: the new row is inserted directly and progress frames
      // patch it in place. A terminal frame still refreshes history once.
      void invalidateNonHistoryDocuments(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.subscription })
    },
  })
}

export function useDeleteDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.delete(`/api/documents/${id}`),
    onSuccess: (_data, id) => {
      clearDocumentTerminalState(id)
      void invalidateNonHistoryDocuments(queryClient)
      void refreshDocumentHistory(queryClient)
    },
  })
}

export function useRetryDocument() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => apiClient.post<ApiResponse>(`/api/documents/${id}/retry`),
    onSuccess: (_data, id) => {
      clearDocumentTerminalState(id)
      void invalidateNonHistoryDocuments(queryClient)
      void refreshDocumentHistory(queryClient)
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
