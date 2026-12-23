import {
  REQUEST_ATTACHMENT_MAX_BYTES,
  REQUEST_ATTACHMENT_MIME_TYPES,
} from '@rrhh/contracts';

export { REQUEST_ATTACHMENT_MAX_BYTES, REQUEST_ATTACHMENT_MIME_TYPES };

const EXTENSIONS_BY_MIME: Record<string, readonly string[]> = {
  'application/pdf': ['pdf'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
};

/**
 * Validación de UX previa a la subida. El backend vuelve a validar MIME,
 * extensión, firma binaria, tamaño y duplicados por SHA-256.
 */
export function validateAttachmentSelection(file: File): string | null {
  if (!file.name || file.name.length > 180) {
    return 'El nombre del archivo no es válido.';
  }
  const dotIndex = file.name.lastIndexOf('.');
  const extension = dotIndex >= 0 ? file.name.slice(dotIndex + 1).toLowerCase() : '';
  const mimeType = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
  const allowed = EXTENSIONS_BY_MIME[mimeType];
  if (!allowed || !allowed.includes(extension)) {
    return 'Tipo de adjunto no permitido: solo PDF, PNG o JPEG y la extensión debe coincidir.';
  }
  if (file.size === 0) {
    return 'El archivo está vacío.';
  }
  if (file.size > REQUEST_ATTACHMENT_MAX_BYTES) {
    return `El archivo supera el tamaño máximo permitido (${Math.floor(
      REQUEST_ATTACHMENT_MAX_BYTES / 1024,
    )} KB).`;
  }
  return null;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(kb >= 10 ? 0 : 1)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}
