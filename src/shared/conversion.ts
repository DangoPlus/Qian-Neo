import type { ConversionEncoderPresetId, ConversionFormat } from './types'

export const DEFAULT_CONVERSION_NAMING_TEMPLATE = '{artist} - {title}'

export const DEFAULT_ENCODER_PRESET_BY_FORMAT: Record<ConversionFormat, ConversionEncoderPresetId> = {
  wav: 'wav-pcm16',
  mp3: 'mp3-standard',
  flac: 'flac-balanced',
  m4a: 'm4a-standard'
}
