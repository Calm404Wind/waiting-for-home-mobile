from base64 import b64encode
from functools import lru_cache
from io import BytesIO
from threading import BoundedSemaphore

from PIL import Image, ImageOps


PREVIEW_SETTINGS = {'card': (640, 73), 'thumb': (260, 73), 'swipe': (480, 62), 'inline': (72, 30)}
MAX_INLINE_BYTES = 1536
ORIGINAL_TYPES = {
    '.avif': 'image/avif', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
}
_RENDER_SLOTS = BoundedSemaphore(2)


def _render(image, edge, quality, limit):
    if image.width * image.height > 32_000_000:
        return None
    image.thumbnail((edge, edge), Image.Resampling.LANCZOS, reducing_gap=3.0)
    preview = ImageOps.exif_transpose(image)
    if preview.mode not in ('RGB', 'RGBA'):
        mode = 'RGBA' if 'A' in preview.getbands() or 'transparency' in preview.info else 'RGB'
        preview = preview.convert(mode)
    output = BytesIO()
    preview.save(output, format='WEBP', quality=quality, method=3)
    return output.getvalue() if output.tell() <= limit else None


@lru_cache(maxsize=256)
def _encode(path, view, size, modified_ns):
    # The archive is read-only. The stat values also invalidate entries if it is replaced.
    if size > 32 * 1024 * 1024:
        return None
    edge, quality = PREVIEW_SETTINGS[view]
    limit = MAX_INLINE_BYTES if view == 'inline' else size - 1
    with _RENDER_SLOTS:
        try:
            with Image.open(path) as image:
                try:
                    return _render(image, edge, quality, limit)
                except OSError as error:
                    if image.format != 'JPEG' or not str(error).startswith('image file is truncated'):
                        return None
            # Some archived JPEGs (e.g. Aqua) omit the closing marker. Finish the preview copy only.
            with path.open('rb') as source:
                raw = source.read(size + 1)
            if len(raw) != size or raw.endswith(b'\xff\xd9'):
                return None
            with Image.open(BytesIO(raw + b'\xff\xd9')) as jpeg:
                return _render(jpeg, edge, quality, limit)
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            # Some archived formats may lack a local decoder. Serve the original in that case.
            return None


def photo_preview(path, view, stat):
    return _encode(path, view, stat.st_size, stat.st_mtime_ns)


def inline_photo_url(path):
    try:
        data = photo_preview(path, 'inline', path.stat())
    except OSError:
        return None
    if data is not None:
        return 'data:image/webp;base64,' + b64encode(data).decode('ascii')
    return None
