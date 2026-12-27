import { QueryClient } from '@tanstack/react-query'
import { ApiError } from './api'

export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      // Refusals and missing things stay that way; a hiccup of the connection deserves another go.
      retry: (failures, error) => failures < 2 && (!(error instanceof ApiError) || error.status === 0 || error.status >= 503),
      retryDelay: (attempt) => 600 * 2 ** attempt,
    },
  },
})
