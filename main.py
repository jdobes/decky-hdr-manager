import json
import os

# Provided by Decky Loader
import decky


def settings_path() -> str:
    return os.path.join(decky.DECKY_PLUGIN_SETTINGS_DIR, "settings.json")


class Plugin:
    """Stores the frontend's settings. All HDR logic lives in the frontend."""

    async def load_settings(self) -> dict:
        path = settings_path()
        try:
            with open(path, encoding="utf-8") as file:
                settings = json.load(file)
        except FileNotFoundError:
            return {}
        except ValueError:
            # Keep the broken file for inspection rather than overwriting it.
            decky.logger.exception("Settings file is corrupt, starting over")
            os.replace(path, path + ".corrupt")
            return {}
        return settings if isinstance(settings, dict) else {}

    async def save_settings(self, settings: dict) -> bool:
        path = settings_path()
        temporary = path + ".tmp"
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(temporary, "w", encoding="utf-8") as file:
                json.dump(settings, file, indent=2)
                file.flush()
                os.fsync(file.fileno())
            os.replace(temporary, path)
        except OSError:
            decky.logger.exception("Couldn't save settings")
            return False
        return True

    async def log(self, message: str) -> None:
        decky.logger.info(message)

    async def _main(self):
        decky.logger.info("HDR Manager loaded")

    async def _unload(self):
        decky.logger.info("HDR Manager unloaded")
