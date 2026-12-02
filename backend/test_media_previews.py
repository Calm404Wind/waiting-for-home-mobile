import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from . import server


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
                for view, expected in [('card', (320, 640)), ('thumb', (130, 260))]:
                    response = client.get('/media/example', params={'view': view})
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers['content-type'], 'image/webp')
                    self.assertLess(len(response.content), len(original))
                    with Image.open(BytesIO(response.content)) as preview:
                        self.assertEqual(preview.size, expected)
                self.assertEqual(client.get('/media/example').content, original)
                self.assertEqual(client.get('/media/example?view=unbounded').status_code, 422)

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
