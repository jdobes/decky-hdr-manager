import asyncio
import logging
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

# Decky Loader injects this module at runtime.
decky = types.ModuleType("decky")
decky.logger = logging.getLogger("test")
decky.logger.addHandler(logging.NullHandler())
decky.logger.propagate = False
decky.DECKY_PLUGIN_SETTINGS_DIR = ""
sys.modules["decky"] = decky
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

import main  # noqa: E402


class SettingsTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        # Doesn't exist yet, as on a fresh install.
        decky.DECKY_PLUGIN_SETTINGS_DIR = os.path.join(directory.name, "settings")
        self.plugin = main.Plugin()

    def load(self):
        return asyncio.run(self.plugin.load_settings())

    def save(self, settings):
        return asyncio.run(self.plugin.save_settings(settings))

    def write_raw(self, content):
        os.makedirs(decky.DECKY_PLUGIN_SETTINGS_DIR, exist_ok=True)
        with open(main.settings_path(), "w", encoding="utf-8") as file:
            file.write(content)

    def test_missing_file_is_empty(self):
        self.assertEqual(self.load(), {})

    def test_round_trip(self):
        settings = {"enabled": True, "profiles": {"10": {"hdr": True, "name": "Žlutý kůň"}}}
        self.assertTrue(self.save(settings))
        self.assertEqual(self.load(), settings)
        self.assertEqual(os.listdir(decky.DECKY_PLUGIN_SETTINGS_DIR), ["settings.json"])

    def test_corrupt_file_is_kept_aside(self):
        self.write_raw("{not json")
        self.assertEqual(self.load(), {})
        self.assertTrue(os.path.exists(main.settings_path() + ".corrupt"))

    def test_non_object_is_ignored(self):
        self.write_raw("[1, 2]")
        self.assertEqual(self.load(), {})

    def test_failed_save_keeps_the_old_file(self):
        self.save({"enabled": True})
        with mock.patch("main.os.replace", side_effect=OSError("disk full")):
            self.assertFalse(self.save({"enabled": False}))
        self.assertEqual(self.load(), {"enabled": True})


if __name__ == "__main__":
    unittest.main()
