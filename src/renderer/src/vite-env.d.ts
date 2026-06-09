/// <reference types="vite/client" />

import type { QianApi } from '../../shared/types'

declare global {
  interface Window {
    qian: QianApi
  }
}
