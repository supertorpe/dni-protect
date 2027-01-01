import type { Quad } from './types'

export interface DetectionResult {
  /** 'detected' / 'not-found' only: failures reject with DetectionError
   *  (F-19), never resolve a status:'error' sentinel. */
  status: 'detected' | 'not-found'
  corners: Quad | null
  confidence: number
  width: number
  height: number
  message?: string
}