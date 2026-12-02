import tempfile
import unittest
from base64 import b64decode
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from . import server
from .previews import MAX_INLINE_BYTES, inline_photo_url


class MediaPreviewTests(unittest.TestCase):
    def test_oriented_cover_and_original_are_distinct(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'portrait.jpg'
            image = Image.new('RGB', (1024, 512), '#5a9476')
            exif = image.getexif()
            exif[274] = 6
            image.save(path, exif=exif)
            original = path.read_bytes()
            with patch.object(server.catalogue, 'media_file', return_value=path):
                client = TestClient(server.app, base_url='http://localhost')
                for view, expected in [('card', (320, 640)), ('swipe', (240, 480)), ('thumb', (130, 260))]:
                    response = client.get('/media/example', params={'view': view})
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers['content-type'], 'image/webp')
                    self.assertLess(len(response.content), len(original))
                    with Image.open(BytesIO(response.content)) as preview:
                        self.assertEqual(preview.size, expected)
                self.assertEqual(client.get('/media/example').content, original)
                self.assertEqual(client.get('/media/example?view=unbounded').status_code, 422)

    def test_inline_preview_handles_archived_jpeg_with_missing_final_marker(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'partial.jpg'
            Image.new('RGB', (800, 400), '#bb4411').save(path)
            original = path.read_bytes()[:-2]
            path.write_bytes(original)
            header, encoded = inline_photo_url(path).split(',', 1)
            data = b64decode(encoded, validate=True)
            self.assertEqual(header, 'data:image/webp;base64')
            self.assertLessEqual(len(data), MAX_INLINE_BYTES)
            with Image.open(BytesIO(data)) as picture:
                self.assertEqual((picture.format, picture.size), ('WEBP', (72, 36)))
                self.assertGreater(picture.getpixel((2, 2))[0], 150)
            self.assertEqual(path.read_bytes(), original)

    def test_unreadable_preview_preserves_source_and_missing_has_404(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'archive.webp'
            path.write_bytes(b'undecodable archived image')
            with patch.object(server.catalogue, 'media_file', return_value=path):
                client = TestClient(server.app, base_url='http://localhost')
                response = client.get('/media/example?view=thumb')
                self.assertEqual(response.headers['content-type'], 'image/webp')
                self.assertEqual(response.content, path.read_bytes())
                path.unlink()
                self.assertEqual(client.get('/media/example?view=thumb').status_code, 404)
