import Image from 'next/image';
import { getTranslations } from 'next-intl/server';
import { ImagePicker } from '@/components/owner/image-picker';
import { InlineButton } from '@/components/owner/inline-button';
import { Fieldset } from '@/components/ui/form';
import type { MenuImage } from '@/lib/db/types';
import { mediaUrl } from '@/lib/media';
import { moveItemAction, removeProductImageAction, uploadProductImageAction } from '../actions';

const MAX_PHOTOS = 5;

/** The product's photos: the first one is the main photo visitors see. */
export async function ProductPhotos({ restaurantId, productId, images }: { restaurantId: string; productId: string; images: MenuImage[] }) {
  const t = await getTranslations('owner.images');
  const returnTo = `menu/products/${productId}`;
  return (
    <Fieldset legend={t('title')} description={t('hint', { max: MAX_PHOTOS })}>
      {images.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="product-photos">
          {images.map((image, index) => {
            const url = mediaUrl(image.path, 'thumb');
            return (
              <li key={image.id} className="space-y-2">
                <div className="relative">
                  {url ? (
                    <Image
                      src={url}
                      alt={t('photoAlt', { number: index + 1 })}
                      width={240}
                      height={240}
                      unoptimized
                      className="aspect-square w-full rounded-lg bg-stone-100 object-cover"
                    />
                  ) : null}
                  {index === 0 ? (
                    <span className="absolute start-2 top-2 rounded-full bg-stone-900/80 px-2 py-0.5 text-xs text-white">{t('main')}</span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {index > 0 ? (
                    <form action={moveItemAction.bind(null, restaurantId, 'image', image.id, -1, returnTo)}>
                      <InlineButton>{t('moveFirst')}</InlineButton>
                    </form>
                  ) : null}
                  <form action={removeProductImageAction.bind(null, restaurantId, image.id, returnTo)}>
                    <InlineButton className="text-red-700">{t('remove')}</InlineButton>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-stone-500">{t('none')}</p>
      )}
      {images.length < MAX_PHOTOS ? (
        <ImagePicker
          name="product-photo"
          label={images.length === 0 ? t('addFirst') : t('add')}
          variant={images.length === 0 ? 'primary' : 'outline'}
          action={uploadProductImageAction.bind(null, restaurantId, productId)}
        />
      ) : null}
    </Fieldset>
  );
}
