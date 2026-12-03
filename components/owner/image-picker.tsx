'use client';

import { useRef, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { buttonClasses, type ButtonVariant } from '@/components/ui/button';
import type { ErrorKey } from '@/lib/errors';
import { MAX_UPLOAD_BYTES } from '@/lib/media';
import { cn } from '@/lib/utils';

export type UploadResult = { error?: ErrorKey } | void;

const LONGEST_SIDE = 2000;

/**
 * Phone photos are often 4000 px and several megabytes. Scaling them down in the browser first
 * keeps uploads quick on mobile data and under the server's request limit. The server re-encodes
 * every photo anyway, so this step only needs to be good enough; when it fails, the original goes.
 */
async function shrink(file: File): Promise<Blob> {
  if (file.size <= 600 * 1024 && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    // PNG keeps a logo's transparent background; photos travel as JPEG
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export function ImagePicker({
  action,
  label,
  variant = 'outline',
  name,
}: {
  /** a Server Action that receives FormData with the file under "image" */
  action: (formData: FormData) => Promise<UploadResult>;
  label: string;
  variant?: ButtonVariant;
  /** stable id for the input (tests and labels) */
  name: string;
}) {
  const t = useTranslations();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [stage, setStage] = useState<'idle' | 'preparing' | 'uploading'>('idle');
  const [pending, startTransition] = useTransition();
  const busy = pending || stage !== 'idle';

  async function onPick(file: File | undefined) {
    if (!file) return;
    setError(null);
    setStage('preparing');
    const blob = await shrink(file);
    if (input.current) input.current.value = '';
    if (blob.size > MAX_UPLOAD_BYTES) {
      setStage('idle');
      setError('IMAGE_TOO_LARGE');
      return;
    }
    const formData = new FormData();
    formData.append('image', blob, blob.type === 'image/png' ? 'image.png' : 'image.jpg');
    setStage('uploading');
    startTransition(async () => {
      const result = await action(formData);
      setStage('idle');
      if (result?.error) setError(result.error);
    });
  }

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={name}
        className={cn(buttonClasses(variant, 'sm'), 'cursor-pointer', busy && 'pointer-events-none opacity-60')}
        aria-disabled={busy || undefined}
      >
        {busy ? (
          <span className="size-4 animate-spin rounded-full border-2 border-current border-e-transparent" aria-hidden="true" />
        ) : null}
        {stage === 'preparing' ? t('owner.images.preparing') : busy ? t('owner.images.uploading') : label}
      </label>
      <input
        ref={input}
        id={name}
        name={name}
        type="file"
        accept="image/*"
        className="sr-only"
        disabled={busy}
        onChange={(event) => void onPick(event.target.files?.[0])}
      />
      {error ? (
        <p role="alert" className="text-xs font-medium text-red-600">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </div>
  );
}
