from functools import lru_cache
from io import BytesIO
from threading import BoundedSemaphore

from PIL import Image, ImageOps


PREVIEW_EDGES = {'card': 640, 'thumb': 260}
ORIGINAL_TYPES = {
    '.avif': 'image/avif', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
}
_RENDER_SLOTS = BoundedSemaphore(2)


@lru_cache(maxsize=192)
def _encode(path, edge, size, modified_ns):
    # The archive is read-only. The stat values also invalidate entries if it is replaced.
    if size > 32 * 1024 * 1024:
        return None
    with _RENDER_SLOTS:
        try:
            with Image.open(path) as image:
                if image.width * image.height > 32_000_000:
                    return None
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS, reducing_gap=3.0)
                preview = ImageOps.exif_transpose(image)
                if preview.mode not in ('RGB', 'RGBA'):
                    mode = 'RGBA' if 'A' in preview.getbands() or 'transparency' in preview.info else 'RGB'
                    preview = preview.convert(mode)
                output = BytesIO()
                preview.save(output, format='WEBP', quality=73, method=3)
                return output.getvalue() if output.tell() < size else None
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
            # Some archived formats may lack a local decoder. Serve the original in that case.
            return None


def photo_preview(path, view, stat):
    return _encode(path, PREVIEW_EDGES[view], stat.st_size, stat.st_mtime_ns)
